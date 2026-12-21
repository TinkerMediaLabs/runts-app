// Creator Pool formula v2: the monthly split (specs sections 102, 102e and the Creator Pool Terms, Draft 0.3). Pure logic, no storage.
// Three layers: New-story payment, Best-new-story bonus, Listening (points). Money is whole cents; everything is integer or BigInt arithmetic
// and the lines add up to the Royalty Pool to the cent (largest remainder, ties by story id). The royalty model spreadsheet is the reference:
// src/__tests__/creatorPoolV2.test.ts compares this code with figures recalculated from that workbook.

export const FORMULA_V2 = 2;
export type Band = 'Short' | 'Medium' | 'Long';
export const BANDS: Band[] = ['Short', 'Medium', 'Long'];

// Every figure the Terms (Schedule B) says Runts may change. A run stores the values it used (PoolRun.paramsJson).
export type ParamsV2 = {
  poolBp: number;               // share of net subscription revenue (basis points)
  newStoryBp: number;           // share of the Royalty Pool for the New-story payment layer
  bonusBp: number;              // share for the Best-new-story bonus layer; Listening is the rest
  shortMaxMinutes: number;      // Short: up to this many minutes
  mediumMaxMinutes: number;     // Medium: up to this; longer is Long
  bandFixedBp: [number, number, number];   // Short, Medium, Long fixed shares of Listening and bonus money
  bandBlendFixedBp: number;     // weight on the fixed shares; the rest follows each band's actual points
  listenerPoints100: number;    // points per qualified listener, in hundredths (100 = 1 point)
  commentPoints100: number;
  sharePoints100: number;       // a rating earns rating/10 points (the app rates 1 to 10)
  freshBp: number;              // multiplier on activity in a story's first 28 days (15000 = 1.5x)
  newMaxPerAuthor: number;      // New-story payments per author per month
  newCapCents: number;          // most one story can receive from the New-story layer
  newMinListeners: number;      // window listeners needed for the New-story payment
  newMinAvgTenths: number;      // window average rating needed (in tenths: 60 = 6.0)
  bonusMinListeners: number;
  bonusMinRatings: number;
  bonusMinAvgTenths: number;    // 70 = 7.0
  placeBp: [number, number, number];       // 1st, 2nd, 3rd place shares of a band's bonus money
  rankMode: 1 | 2;              // 1 = window points (popularity), 2 = window points per listener
  minPayoutCents: number;
};

export const DEFAULT_PARAMS_V2: ParamsV2 = {
  poolBp: 3000, newStoryBp: 1000, bonusBp: 1500,
  shortMaxMinutes: 20, mediumMaxMinutes: 50,
  bandFixedBp: [2500, 4000, 3500], bandBlendFixedBp: 3000,
  listenerPoints100: 100, commentPoints100: 100, sharePoints100: 100, freshBp: 15000,
  newMaxPerAuthor: 2, newCapCents: 10000, newMinListeners: 10, newMinAvgTenths: 60,
  bonusMinListeners: 25, bonusMinRatings: 5, bonusMinAvgTenths: 70,
  placeBp: [5000, 3000, 2000], rankMode: 1,
  minPayoutCents: 2500,
};

export type MonthCounters = {
  listeners: number; listenersWin: number;
  ratingsN: number; ratingsSum: number; ratingsNWin: number; ratingsSumWin: number;
  commenters: number; commentersWin: number; sharers: number; sharersWin: number;
};
export type WindowCounters = { listeners: number; ratingsN: number; ratingsSum: number; commenters: number; sharers: number };

export type StoryInputV2 = {
  storyId: string;
  payeeId?: string | null;            // blank = Runts-owned: counts in Listening (Runts keeps it), never in the two bonuses
  durationSeconds?: number | null;
  liveAt?: string | null;             // go-live moment (ISO); orders an author's stories and breaks ties
  month: MonthCounters;               // this month's counters
  window?: WindowCounters & { endsThisMonth: boolean };   // the 28-day window's totals, for stories whose window ends this month
};
export type PayeeInput = { payeeId: string; agreementSigned?: boolean; taxOnFile?: boolean; payoutReady?: boolean };
export type RunInputV2 = {
  netRevenueCents: number;
  params?: Partial<ParamsV2>;
  stories: StoryInputV2[];
  payees: PayeeInput[];
  carriedInCents?: Record<string, number>;
};

export type StoryLineV2 = {
  storyId: string; payeeId: string | null; band: Band;
  listeners: number; ratingsN: number; ratingsSum: number; commenters: number; sharers: number;   // this month, as counted
  pointsMicro: number;                // Listening points in millionths of a point (1,000,000 = 1 point)
  windowEndsThisMonth: boolean;
  windowListeners: number; windowRatingsN: number; windowRatingsSum: number; windowComments: number; windowShares: number;
  newStoryCents: number; bonusCents: number; bonusPlace: 0 | 1 | 2 | 3; listeningCents: number; amountCents: number;
};
export type StatementStatus = 'payable' | 'carried' | 'held';
export type Statement = {
  payeeId: string; earnedCents: number; carriedInCents: number; payableCents: number; status: StatementStatus;
  heldReasons: string[]; carriedOutCents: number; storyIds: string[];
};
export type BandSummary = { band: Band; stories: number; pointsMicro: number; shareBp: number; listeningCents: number; bonusPoolCents: number; bonusPaidCents: number };
export type RunResultV2 = {
  formula: 2; params: ParamsV2;
  poolCents: number; newStoryPoolCents: number; bonusPoolCents: number; listeningBaseCents: number;
  newStoryPaidCents: number; bonusPaidCents: number; listeningCents: number;     // listeningCents includes the roll-over
  unspentNewCents: number; unspentBonusCents: number;
  bands: BandSummary[]; lines: StoryLineV2[]; statements: Statement[];
  runtsKeepsCents: number; unallocatedCents: number;
};

const isCount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const cmp = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

export function validateV2(input: RunInputV2): string | null {
  if (!isCount(input.netRevenueCents)) return 'Net revenue must be a whole number of cents, zero or more.';
  const p = { ...DEFAULT_PARAMS_V2, ...(input.params ?? {}) };
  if (!Number.isInteger(p.poolBp) || p.poolBp < 0 || p.poolBp > 10000) return 'Pool share must be between 0% and 100%.';
  if (p.newStoryBp < 0 || p.bonusBp < 0 || p.newStoryBp + p.bonusBp > 10000) return 'The two bonus layers together cannot exceed 100% of the pool.';
  if (p.bandFixedBp.reduce((a, b) => a + b, 0) !== 10000) return 'Band shares must add to 100%.';
  if (p.placeBp.reduce((a, b) => a + b, 0) !== 10000) return 'Place shares must add to 100%.';
  if (p.bandBlendFixedBp < 0 || p.bandBlendFixedBp > 10000) return 'The weight on fixed band shares must be between 0% and 100%.';
  if (p.shortMaxMinutes <= 0 || p.mediumMaxMinutes <= p.shortMaxMinutes) return 'Length bands are out of order.';
  if (p.freshBp < 10000) return 'The fresh multiplier cannot be below 1.';
  const seen = new Set<string>();
  for (const s of input.stories) {
    if (!s.storyId) return 'A story has no id.';
    if (seen.has(s.storyId)) return `Story ${s.storyId} appears twice.`;
    seen.add(s.storyId);
    for (const [k, v] of Object.entries(s.month)) if (!isCount(v)) return `Story ${s.storyId} has an invalid ${k}.`;
    if (s.window) for (const [k, v] of Object.entries(s.window)) if (k !== 'endsThisMonth' && !isCount(v)) return `Story ${s.storyId} has an invalid window ${k}.`;
  }
  const ids = new Set<string>();
  for (const p2 of input.payees) { if (ids.has(p2.payeeId)) return `Payee ${p2.payeeId} appears twice.`; ids.add(p2.payeeId); }
  for (const [id, c] of Object.entries(input.carriedInCents ?? {})) if (!isCount(c)) return `Carried balance for ${id} is invalid.`;
  return null;
}

/** Share `total` cents by weights, exactly: floors first, then the leftover cents go to the largest remainders (ties by position). */
export function allocate(total: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (total <= 0n || sum <= 0n) return weights.map(() => 0n);
  const out = weights.map(w => (total * w) / sum);
  const rem = weights.map((w, i) => ({ i, r: (total * w) % sum }));
  let left = Number(total - out.reduce((a, b) => a + b, 0n));
  rem.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; k < left; k++) out[rem[k].i] += 1n;
  return out;
}

export function bandOf(durationSeconds: number | null | undefined, p: ParamsV2): Band {
  if (!durationSeconds || durationSeconds <= 0) return 'Medium';       // length unknown: the middle band
  const min = durationSeconds / 60;
  return min <= p.shortMaxMinutes ? 'Short' : min <= p.mediumMaxMinutes ? 'Medium' : 'Long';
}

export function computePoolV2(input: RunInputV2): RunResultV2 {
  const err = validateV2(input);
  if (err) throw new Error(err);
  const p: ParamsV2 = { ...DEFAULT_PARAMS_V2, ...(input.params ?? {}) };
  const poolCents = Number((BigInt(input.netRevenueCents) * BigInt(p.poolBp)) / 10000n);
  const pool = BigInt(poolCents);
  const newPool = (pool * BigInt(p.newStoryBp)) / 10000n;
  const bonusPool = (pool * BigInt(p.bonusBp)) / 10000n;
  const listeningBase = pool - newPool - bonusPool;
  const payeeOk = new Set(input.payees.map(x => x.payeeId));

  const L = BigInt(p.listenerPoints100), C = BigInt(p.commentPoints100), S = BigInt(p.sharePoints100);
  type W = StoryLineV2 & { _pts: bigint; _winPts100: bigint; _liveAt: string; _paid: boolean };
  const lines: W[] = input.stories.map(s => {
    const m = s.month, paid = !!s.payeeId && payeeOk.has(s.payeeId);
    const base100 = BigInt(m.listeners) * L + BigInt(m.ratingsSum) * 10n + BigInt(m.commenters) * C + BigInt(m.sharers) * S;
    const win100 = BigInt(m.listenersWin) * L + BigInt(m.ratingsSumWin) * 10n + BigInt(m.commentersWin) * C + BigInt(m.sharersWin) * S;
    const pts = base100 * 10000n + win100 * BigInt(p.freshBp - 10000);          // millionths of a point
    const w = s.window;
    const winPts100 = w ? BigInt(w.listeners) * L + BigInt(w.ratingsSum) * 10n + BigInt(w.commenters) * C + BigInt(w.sharers) * S : 0n;
    return {
      storyId: s.storyId, payeeId: paid ? s.payeeId! : null, band: bandOf(s.durationSeconds, p),
      listeners: m.listeners, ratingsN: m.ratingsN, ratingsSum: m.ratingsSum, commenters: m.commenters, sharers: m.sharers,
      pointsMicro: Number(pts), windowEndsThisMonth: !!w?.endsThisMonth,
      windowListeners: w?.listeners ?? 0, windowRatingsN: w?.ratingsN ?? 0, windowRatingsSum: w?.ratingsSum ?? 0, windowComments: w?.commenters ?? 0, windowShares: w?.sharers ?? 0,
      newStoryCents: 0, bonusCents: 0, bonusPlace: 0 as 0 | 1 | 2 | 3, listeningCents: 0, amountCents: 0,
      _pts: pts, _winPts100: winPts100, _liveAt: s.liveAt ?? '', _paid: paid,
    };
  }).sort((a, b) => (a.storyId < b.storyId ? -1 : a.storyId > b.storyId ? 1 : 0));

  // ── New-story payment: the first N window-ending stories of each author (by go-live), each needs enough listeners and a good enough average ──
  const byAuthor = new Map<string, W[]>();
  for (const l of lines) if (l._paid && l.windowEndsThisMonth) byAuthor.set(l.payeeId!, [...(byAuthor.get(l.payeeId!) ?? []), l]);
  const eligibleNew: W[] = [];
  for (const list of byAuthor.values()) {
    list.sort((a, b) => (a._liveAt === b._liveAt ? (a.storyId < b.storyId ? -1 : 1) : a._liveAt < b._liveAt ? -1 : 1));
    for (const l of list.slice(0, p.newMaxPerAuthor)) {
      const avgOk = l.windowRatingsN > 0 && l.windowRatingsSum * 10 >= p.newMinAvgTenths * l.windowRatingsN;
      if (l.windowListeners >= p.newMinListeners && avgOk) eligibleNew.push(l);
    }
  }
  let newPaid = 0n;
  if (eligibleNew.length) {
    const each = (() => { const e = newPool / BigInt(eligibleNew.length); const cap = BigInt(p.newCapCents); return e < cap ? e : cap; })();
    for (const l of eligibleNew) { l.newStoryCents = Number(each); newPaid += each; }
  }
  const unspentNew = newPool - newPaid;

  // ── Band shares: a blend of the fixed shares and each band's actual points; a band with no points takes no money (the others share it) ──
  const bandPts: Record<Band, bigint> = { Short: 0n, Medium: 0n, Long: 0n };
  for (const l of lines) bandPts[l.band] += l._pts;
  const totalPts = BANDS.reduce((t, b) => t + bandPts[b], 0n);
  const wFix = BigInt(p.bandBlendFixedBp);
  const bandWeight = BANDS.map((b, i) => bandPts[b] > 0n ? wFix * BigInt(p.bandFixedBp[i]) * totalPts + (10000n - wFix) * 10000n * bandPts[b] : 0n);
  const weightSum = bandWeight.reduce((a, b) => a + b, 0n);

  // ── Best-new-story bonus: top 3 of each band among qualifying window-ending author stories ──
  const bonusByBand = allocate(bonusPool, bandWeight);
  let bonusPaid = 0n;
  const cmpRank = (a: W, b: W): number => {                // best first
    let c = 0;
    if (p.rankMode === 1) c = cmp(b._winPts100, a._winPts100);
    else c = cmp(b._winPts100 * BigInt(a.windowListeners || 1), a._winPts100 * BigInt(b.windowListeners || 1));
    if (c) return c;
    c = cmp(BigInt(b.windowRatingsSum) * BigInt(a.windowRatingsN || 1), BigInt(a.windowRatingsSum) * BigInt(b.windowRatingsN || 1));   // higher average rating
    if (c) return c;
    if (a._liveAt !== b._liveAt) return a._liveAt < b._liveAt ? -1 : 1;                                                              // earlier go-live
    return a.storyId < b.storyId ? -1 : a.storyId > b.storyId ? 1 : 0;
  };
  BANDS.forEach((band, bi) => {
    const contenders = lines.filter(l => l._paid && l.band === band && l.windowEndsThisMonth && l.windowListeners >= p.bonusMinListeners
      && l.windowRatingsN >= p.bonusMinRatings && l.windowRatingsSum * 10 >= p.bonusMinAvgTenths * l.windowRatingsN).sort(cmpRank);
    contenders.slice(0, 3).forEach((l, k) => {
      const amt = (bonusByBand[bi] * BigInt(p.placeBp[k])) / 10000n;
      l.bonusCents = Number(amt); l.bonusPlace = (k + 1) as 1 | 2 | 3; bonusPaid += amt;
    });
  });
  const unspentBonus = bonusPool - bonusPaid;

  // ── Listening: what is left of the pool (with the unspent bonus money) is shared by band, then by points inside the band ──
  const listening = listeningBase + unspentNew + unspentBonus;
  let unallocated = 0n;
  const listenByBand = allocate(listening, bandWeight);
  if (totalPts === 0n || weightSum === 0n) unallocated = listening;
  BANDS.forEach((band, bi) => {
    const members = lines.filter(l => l.band === band && l._pts > 0n);
    if (!members.length) return;
    const parts = allocate(listenByBand[bi], members.map(l => l._pts));
    members.forEach((l, k) => { l.listeningCents = Number(parts[k]); });
  });
  for (const l of lines) l.amountCents = l.newStoryCents + l.bonusCents + l.listeningCents;

  // ── Statements per payee (same holds as v1: agreement, tax, payout method; under the minimum carries forward) ──
  const earned = new Map<string, { cents: number; storyIds: string[] }>();
  let runtsKeeps = 0;
  for (const l of lines) {
    if (!l.payeeId) { runtsKeeps += l.amountCents; continue; }
    const e = earned.get(l.payeeId) ?? { cents: 0, storyIds: [] };
    e.cents += l.amountCents; e.storyIds.push(l.storyId); earned.set(l.payeeId, e);
  }
  const carried = input.carriedInCents ?? {};
  const ids = new Set<string>([...earned.keys(), ...Object.keys(carried).filter(k => (carried[k] ?? 0) > 0 && payeeOk.has(k))]);
  const statements: Statement[] = [...ids].sort().map(payeeId => {
    const pe = input.payees.find(x => x.payeeId === payeeId)!;
    const e = earned.get(payeeId) ?? { cents: 0, storyIds: [] };
    const carriedIn = carried[payeeId] ?? 0, payable = e.cents + carriedIn;
    const heldReasons: string[] = [];
    if (!pe.agreementSigned) heldReasons.push('agreement not signed');
    if (!pe.taxOnFile) heldReasons.push('tax details missing');
    if (!pe.payoutReady) heldReasons.push('payout method not set up');
    let status: StatementStatus = 'payable';
    if (heldReasons.length) status = 'held'; else if (payable < p.minPayoutCents) status = 'carried';
    return { payeeId, earnedCents: e.cents, carriedInCents: carriedIn, payableCents: payable, status, heldReasons, carriedOutCents: status === 'payable' ? 0 : payable, storyIds: e.storyIds };
  });

  const bands: BandSummary[] = BANDS.map((band, bi) => ({
    band, stories: lines.filter(l => l.band === band).length, pointsMicro: Number(bandPts[band]),
    shareBp: weightSum > 0n ? Number((bandWeight[bi] * 10000n) / weightSum) : 0,
    listeningCents: Number(listenByBand[bi]), bonusPoolCents: Number(bonusByBand[bi]),
    bonusPaidCents: lines.filter(l => l.band === band).reduce((t, l) => t + l.bonusCents, 0),
  }));
  const outLines: StoryLineV2[] = lines.map(({ _pts, _winPts100, _liveAt, _paid, ...rest }) => rest);
  const linesTotal = outLines.reduce((t, l) => t + l.amountCents, 0);
  const result: RunResultV2 = {
    formula: 2, params: p, poolCents, newStoryPoolCents: Number(newPool), bonusPoolCents: Number(bonusPool), listeningBaseCents: Number(listeningBase),
    newStoryPaidCents: Number(newPaid), bonusPaidCents: Number(bonusPaid), listeningCents: Number(listening),
    unspentNewCents: Number(unspentNew), unspentBonusCents: Number(unspentBonus),
    bands, lines: outLines, statements, runtsKeepsCents: runtsKeeps, unallocatedCents: Number(unallocated),
  };
  const paidOut = statements.reduce((t, s) => t + s.earnedCents, 0);
  if (linesTotal + result.unallocatedCents !== poolCents || paidOut + runtsKeeps !== linesTotal) throw new Error('The split does not add up to the pool.');
  return result;
}
