// The Creator Pool monthly split (see specs section 86 and the Runts Creator Pool draft). Pure logic, no storage.
// Money is whole cents and the split is exact: the story lines add up to the pool to the cent (largest remainder, ties by story id),
// so a draft can be checked and approved without any rounding doubt. Big products use BigInt, so no amount can lose precision.

export const AUTHOR_AUDIO_WEIGHT_BP = 12500;     // 1.25 times for stories whose finished audio the author supplied (TO CONFIRM in the draft)
export const NORMAL_WEIGHT_BP = 10000;
export const DEFAULT_POOL_BP = 3000;             // 30% of net subscription revenue (owner decision, Dec 12)
export const MIN_PAYOUT_CENTS = 2500;            // under $25 carries forward (Creator Pool draft)

export type AudioBy = 'AUTHOR' | 'RUNTS' | null | undefined;
export type StoryInput = {
  storyId: string;
  payeeId?: string | null;          // who is paid for this story; blank = Runts-owned (Runts keeps its share)
  audioBy?: AudioBy;
  qualified: number;                // qualified listens this month (each listener already capped at 3)
};
export type PayeeInput = { payeeId: string; agreementSigned?: boolean; taxOnFile?: boolean; payoutReady?: boolean };
export type RunInput = {
  netRevenueCents: number;
  poolBp?: number;
  stories: StoryInput[];
  payees: PayeeInput[];
  carriedInCents?: Record<string, number>;      // balances carried from earlier months, by payee
};

export type StoryLine = { storyId: string; payeeId: string | null; audioBy: 'AUTHOR' | 'RUNTS'; qualified: number; weightUnits: number; amountCents: number };
export type StatementStatus = 'payable' | 'carried' | 'held';
export type Statement = {
  payeeId: string; earnedCents: number; carriedInCents: number; payableCents: number;
  status: StatementStatus;               // payable: pay it; carried: under the minimum, rolls forward; held: agreement / tax / payout details missing, rolls forward
  heldReasons: string[];
  carriedOutCents: number;               // what rolls into the next month (0 when payable)
  storyIds: string[];
};
export type RunResult = {
  poolCents: number; totalUnits: number;
  lines: StoryLine[]; statements: Statement[];
  runtsKeepsCents: number;               // the share of Runts-owned stories
  unallocatedCents: number;              // the whole pool when nobody listened (nothing to divide)
};

const isCents = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export function validate(input: RunInput): string | null {
  if (!isCents(input.netRevenueCents)) return 'Net revenue must be a whole number of cents, zero or more.';
  const bp = input.poolBp ?? DEFAULT_POOL_BP;
  if (!Number.isInteger(bp) || bp < 0 || bp > 10000) return 'Pool share must be between 0% and 100%.';
  const seen = new Set<string>();
  for (const s of input.stories) {
    if (!s.storyId) return 'A story has no id.';
    if (seen.has(s.storyId)) return `Story ${s.storyId} appears twice.`;
    seen.add(s.storyId);
    if (!isCents(s.qualified)) return `Story ${s.storyId} has an invalid listen count.`;
  }
  const ids = new Set<string>();
  for (const p of input.payees) { if (ids.has(p.payeeId)) return `Payee ${p.payeeId} appears twice.`; ids.add(p.payeeId); }
  for (const [id, c] of Object.entries(input.carriedInCents ?? {})) if (!isCents(c)) return `Carried balance for ${id} is invalid.`;
  return null;
}

// A month can be run only after it has ended (in UTC), so late-arriving reports of that month are all in.
export const isClosedMonth = (month: string, nowMs: number): boolean =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month < new Date(nowMs).toISOString().slice(0, 7);

export function computePool(input: RunInput): RunResult {
  const err = validate(input);
  if (err) throw new Error(err);
  const bp = BigInt(input.poolBp ?? DEFAULT_POOL_BP);
  const poolCents = Number((BigInt(input.netRevenueCents) * bp) / 10000n);          // whole cents, rounded down

  const payeeOk = new Set(input.payees.map(p => p.payeeId));
  const lines: StoryLine[] = input.stories
    .map(s => {
      const paid = !!s.payeeId && payeeOk.has(s.payeeId);                              // a story pointing at an unknown payee is not paid
      const audioBy: 'AUTHOR' | 'RUNTS' = paid && s.audioBy === 'AUTHOR' ? 'AUTHOR' : 'RUNTS';
      const weightBp = audioBy === 'AUTHOR' ? AUTHOR_AUDIO_WEIGHT_BP : NORMAL_WEIGHT_BP;
      return { storyId: s.storyId, payeeId: paid ? s.payeeId! : null, audioBy, qualified: s.qualified, weightUnits: s.qualified * weightBp, amountCents: 0 };
    })
    .sort((a, b) => (a.storyId < b.storyId ? -1 : a.storyId > b.storyId ? 1 : 0));

  const totalUnits = lines.reduce((t, l) => t + BigInt(l.weightUnits), 0n);
  let unallocatedCents = 0;
  if (totalUnits === 0n) {
    unallocatedCents = poolCents;                                                      // nobody listened: nothing to divide
  } else {
    const pool = BigInt(poolCents);
    const rem: Array<{ i: number; r: bigint }> = [];
    let floors = 0n;
    lines.forEach((l, i) => {
      const num = pool * BigInt(l.weightUnits);
      const f = num / totalUnits;
      lines[i].amountCents = Number(f);
      floors += f;
      rem.push({ i, r: num % totalUnits });
    });
    let leftover = Number(pool - floors);                                              // fewer cents than stories, handed to the biggest remainders
    rem.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
    for (let k = 0; k < leftover; k++) lines[rem[k].i].amountCents += 1;
  }

  const earned = new Map<string, { cents: number; storyIds: string[] }>();
  let runtsKeepsCents = 0;
  for (const l of lines) {
    if (!l.payeeId) { runtsKeepsCents += l.amountCents; continue; }
    const e = earned.get(l.payeeId) ?? { cents: 0, storyIds: [] };
    e.cents += l.amountCents; e.storyIds.push(l.storyId);
    earned.set(l.payeeId, e);
  }

  const carried = input.carriedInCents ?? {};
  const ids = new Set<string>([...earned.keys(), ...Object.keys(carried).filter(k => (carried[k] ?? 0) > 0 && payeeOk.has(k))]);
  const statements: Statement[] = [...ids].sort().map(payeeId => {
    const p = input.payees.find(x => x.payeeId === payeeId)!;
    const e = earned.get(payeeId) ?? { cents: 0, storyIds: [] };
    const carriedIn = carried[payeeId] ?? 0;
    const payable = e.cents + carriedIn;
    const heldReasons: string[] = [];
    if (!p.agreementSigned) heldReasons.push('agreement not signed');
    if (!p.taxOnFile) heldReasons.push('tax details missing');
    if (!p.payoutReady) heldReasons.push('payout method not set up');
    let status: StatementStatus = 'payable';
    if (heldReasons.length) status = 'held';
    else if (payable < MIN_PAYOUT_CENTS) status = 'carried';
    return { payeeId, earnedCents: e.cents, carriedInCents: carriedIn, payableCents: payable, status, heldReasons, carriedOutCents: status === 'payable' ? 0 : payable, storyIds: e.storyIds };
  });

  const result: RunResult = { poolCents, totalUnits: Number(totalUnits), lines, statements, runtsKeepsCents, unallocatedCents };
  const paidOut = statements.reduce((t, s) => t + s.earnedCents, 0);
  const linesTotal = lines.reduce((t, l) => t + l.amountCents, 0);
  if (linesTotal + unallocatedCents !== poolCents || paidOut + runtsKeepsCents !== linesTotal) throw new Error('The split does not add up to the pool.');   // never ship a draft that does not reconcile
  return result;
}

// "2026-12" -> "2027-01" and back. Months must be run in order with none skipped, so no listening is ever left out of a payout.
export function nextMonth(month: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new Error('bad month');
  const y = Number(m[1]), mo = Number(m[2]);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}

export type RunRecord = { month: string; status: string };
// Whether `month` may be run now, given the runs that already exist. Returns an error message, or null when it is fine.
export function runOrderError(month: string, runs: RunRecord[]): string | null {
  const existing = runs.find(r => r.month === month);
  if (existing?.status === 'approved') return `${month} is already approved and cannot be run again.`;
  const others = runs.filter(r => r.month !== month);
  const open = others.find(r => r.status !== 'approved');
  if (open) return `${open.month} is not approved yet. Approve it, or run it again, first.`;
  const latest = others.map(r => r.month).sort().pop();
  if (!latest) return null;                                    // the first run: any closed month
  if (month < latest) return `${month} is earlier than ${latest}, which has already been run.`;
  if (nextMonth(latest) !== month) return `Run ${nextMonth(latest)} first. Months are run in order, none skipped.`;
  return null;
}
