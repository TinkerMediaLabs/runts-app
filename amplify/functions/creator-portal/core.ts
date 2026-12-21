// What a creator sees in the portal (specs section 88). Pure shaping of rows already read for ONE payee. Nothing about listeners
// is ever included: only counts and amounts for this payee's own stories.

export type PayeeRow = { id: string; name: string; agreementSignedAt?: string | null; taxOnFile?: boolean | null; payoutReady?: boolean | null };
export type StatementRow = {
  month: string; earnedCents?: number; carriedInCents?: number; payableCents?: number; carriedOutCents?: number;
  status?: string; heldReasons?: string[]; storyIds?: string[];
};
export type LineRow = {
  month: string; storyId: string; qualified?: number; amountCents?: number; audioBy?: string | null;
  // formula 2 (absent on lines of earlier months)
  band?: string | null; listeners?: number; ratingsN?: number; ratingsSum?: number; commenters?: number; sharers?: number; pointsMicro?: number;
  newStoryCents?: number; bonusCents?: number; bonusPlace?: number; listeningCents?: number;
};
// A payment Runts recorded for one of this payee's months (never includes the internal reference or who recorded it).
export type PayoutRow = { month: string; amountCents?: number; method?: string; paidOn?: string; voidedAt?: string | null };
export type CurrentRow = {
  storyId: string; qualified?: number; seconds?: number;
  listeners?: number; listenersWin?: number; ratingsN?: number; ratingsSum?: number; ratingsSumWin?: number;
  commenters?: number; commentersWin?: number; sharers?: number; sharersWin?: number;
};

export const MAX_MONTHS = 24;
export const MAX_STORIES_PER_MONTH = 200;

const WINDOW_DAYS = 28;
// Points so far this month, with the standard settings (1 per listener, rating/10, 1 per commenter, 1 per sharer, x1.5 on first-28-days activity).
// An estimate for the running month; the calculation that closes the month is the one that counts.
export function pointsSoFar(c: CurrentRow | undefined): number {
  if (!c) return 0;
  const base = n(c.listeners) + n(c.ratingsSum) / 10 + n(c.commenters) + n(c.sharers);
  const win = n(c.listenersWin) + n(c.ratingsSumWin) / 10 + n(c.commentersWin) + n(c.sharersWin);
  return Math.round((base + win * 0.5) * 100) / 100;
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export type PortalData = {
  payee: { name: string; canBePaid: boolean; blockers: string[] };
  summary: { lifetimeEarnedCents: number; latestMonth: string | null; payableCents: number; heldCents: number; paidCents: number };
  months: Array<{
    month: string; earnedCents: number; carriedInCents: number; payableCents: number; carriedOutCents: number;
    status: string; heldReasons: string[]; paid: { paidOn: string; method: string } | null;
    stories: Array<{
      storyId: string; title: string; qualified: number; amountCents: number; audioBy: string | null;
      // formula 2 only: how the story earned (counts, never listeners)
      detail: null | {
        band: string; points: number; listeners: number; ratingsN: number; ratingAvg: number | null; commenters: number; sharers: number;
        newStoryCents: number; bonusCents: number; bonusPlace: number; listeningCents: number;
      };
    }>;
  }>;
  current: { month: string; stories: Array<{
    storyId: string; title: string; qualifiedSoFar: number; minutesSoFar: number;
    // formula 2: points so far this month (an estimate; the month's final points are set when it is calculated), activity counts, go-live
    pointsSoFar: number; listeners: number; ratingsN: number; ratingAvg: number | null; commenters: number; sharers: number;
    liveAt: string | null; firstWindowEnds: string | null; inFirstWindow: boolean;
  }> };
};

export function blockersFor(p: PayeeRow): string[] {
  const out: string[] = [];
  if (!p.agreementSignedAt) out.push('agreement not signed');
  if (p.taxOnFile !== true) out.push('tax details missing');
  if (p.payoutReady !== true) out.push('payout method not set up');
  return out;
}

export function buildPortal(a: {
  payee: PayeeRow;
  approvedMonths: Set<string>;                 // only these months are shown (a draft month is not final)
  statements: StatementRow[];
  lines: LineRow[];
  titles: Record<string, string>;
  currentMonth: string;
  current: CurrentRow[];                       // running totals this month for the payee's stories
  currentStoryIds: string[];                   // every story of the payee (so a story with no listening yet still shows)
  payouts?: PayoutRow[];                       // payments Runts has recorded for this payee (voided ones are ignored)
  goLive?: Record<string, string | null>;      // when each story went live (liveAt, else publishedAt)
  nowMs?: number;                              // for "still in its first 28 days"
}): PortalData {
  const approved = a.statements
    .filter(s => a.approvedMonths.has(s.month))
    .sort((x, y) => (x.month < y.month ? 1 : -1));
  const lifetimeEarnedCents = approved.reduce((t, s) => t + n(s.earnedCents), 0);     // every approved month, not only the ones shown
  const statements = approved.slice(0, MAX_MONTHS);

  // What has been paid. Only payments for approved months count, and a voided payment counts as if it never happened.
  const activePaid = new Map<string, PayoutRow>();
  for (const p of a.payouts ?? []) if (!p.voidedAt && a.approvedMonths.has(p.month)) activePaid.set(p.month, p);
  const paidCents = [...activePaid.values()].reduce((t, p) => t + n(p.amountCents), 0);
  // Owed to the creator right now: every approved payable month that has not been paid, not only the latest one.
  const owedCents = approved.filter(s => s.status === 'payable' && !activePaid.has(s.month)).reduce((t, s) => t + n(s.payableCents), 0);

  const linesByMonth = new Map<string, LineRow[]>();
  for (const l of a.lines) { const arr = linesByMonth.get(l.month) ?? []; arr.push(l); linesByMonth.set(l.month, arr); }
  const title = (id: string) => a.titles[id] ?? 'A story';

  const months = statements.map(s => ({
    month: s.month,
    earnedCents: n(s.earnedCents), carriedInCents: n(s.carriedInCents), payableCents: n(s.payableCents), carriedOutCents: n(s.carriedOutCents),
    status: s.status ?? 'held', heldReasons: s.heldReasons ?? [],
    paid: activePaid.has(s.month) ? { paidOn: String(activePaid.get(s.month)!.paidOn ?? ''), method: String(activePaid.get(s.month)!.method ?? 'other') } : null,
    stories: (linesByMonth.get(s.month) ?? [])
      .sort((x, y) => n(y.amountCents) - n(x.amountCents))
      .slice(0, MAX_STORIES_PER_MONTH)
      .map(l => ({
        storyId: l.storyId, title: title(l.storyId), qualified: n(l.qualified), amountCents: n(l.amountCents), audioBy: l.audioBy ?? null,
        detail: l.band ? {
          band: l.band, points: Math.round(n(l.pointsMicro) / 10_000) / 100, listeners: n(l.listeners), ratingsN: n(l.ratingsN),
          ratingAvg: n(l.ratingsN) > 0 ? Math.round((n(l.ratingsSum) / n(l.ratingsN)) * 10) / 10 : null, commenters: n(l.commenters), sharers: n(l.sharers),
          newStoryCents: n(l.newStoryCents), bonusCents: n(l.bonusCents), bonusPlace: n(l.bonusPlace), listeningCents: n(l.listeningCents),
        } : null,
      })),
  }));

  const latest = months[0] ?? null;
  const blockers = blockersFor(a.payee);
  const byStory = new Map(a.current.map(c => [c.storyId, c]));
  const current = [...new Set(a.currentStoryIds)].slice(0, MAX_STORIES_PER_MONTH * 2).map(id => {
    const c = byStory.get(id);
    const goLive = a.goLive?.[id] ?? null;
    const t = goLive ? Date.parse(goLive) : NaN;
    const windowEnd = Number.isNaN(t) ? null : t + WINDOW_DAYS * 86_400_000;
    return {
      storyId: id, title: title(id), qualifiedSoFar: n(c?.qualified), minutesSoFar: Math.floor(n(c?.seconds) / 60),
      pointsSoFar: pointsSoFar(c), listeners: n(c?.listeners), ratingsN: n(c?.ratingsN),
      ratingAvg: n(c?.ratingsN) > 0 ? Math.round((n(c?.ratingsSum) / n(c?.ratingsN)) * 10) / 10 : null, commenters: n(c?.commenters), sharers: n(c?.sharers),
      liveAt: goLive, firstWindowEnds: windowEnd === null ? null : new Date(windowEnd).toISOString().slice(0, 10),
      inFirstWindow: windowEnd !== null && (a.nowMs ?? Date.now()) < windowEnd,
    };
  }).sort((x, y) => y.qualifiedSoFar - x.qualifiedSoFar || x.title.localeCompare(y.title));

  return {
    payee: { name: a.payee.name, canBePaid: blockers.length === 0, blockers },
    summary: {
      lifetimeEarnedCents,
      latestMonth: latest?.month ?? null,
      payableCents: owedCents,
      heldCents: latest ? latest.carriedOutCents : 0,
      paidCents,
    },
    months,
    current: { month: a.currentMonth, stories: current },
  };
}
