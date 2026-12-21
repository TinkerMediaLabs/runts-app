// Builds the v2 calculation's input from stored rows (pure, no storage; see handler.ts and core2.ts).
// A story's 28-day window starts at liveAt (publishedAt for stories made before scheduling existed) and belongs to the month (UTC) in
// which it ends. A window is never longer than 28 days, so it touches at most two calendar months: the window's totals are the sum of
// the ...Win counters of the month before and of the month itself.
import type { MonthCounters, StoryInputV2, WindowCounters } from './core2';

export const WINDOW_DAYS = 28;
export const ZERO_MONTH: MonthCounters = { listeners: 0, listenersWin: 0, ratingsN: 0, ratingsSum: 0, ratingsNWin: 0, ratingsSumWin: 0, commenters: 0, commentersWin: 0, sharers: 0, sharersWin: 0 };

export type PoolMonthRow = { storyId: string } & Partial<MonthCounters>;
export type StoryFacts = { payeeId: string | null; durationSeconds: number | null; liveAt: string | null; publishedAt: string | null };

const n = (v: unknown): number => { const x = Number(v ?? 0); return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0; };
export const countersOf = (r: PoolMonthRow | undefined): MonthCounters => ({
  listeners: n(r?.listeners), listenersWin: n(r?.listenersWin), ratingsN: n(r?.ratingsN), ratingsSum: n(r?.ratingsSum),
  ratingsNWin: n(r?.ratingsNWin), ratingsSumWin: n(r?.ratingsSumWin), commenters: n(r?.commenters), commentersWin: n(r?.commentersWin),
  sharers: n(r?.sharers), sharersWin: n(r?.sharersWin),
});
const hasActivity = (c: MonthCounters) => Object.values(c).some(v => v > 0);

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** The go-live moment used for the window: liveAt, else publishedAt (ISO strings), else null. */
export const goLiveOf = (f: StoryFacts | undefined): string | null => f?.liveAt || f?.publishedAt || null;

/** The UTC month ("2026-12") in which the story's 28-day window ends, or null when its go-live moment is unknown. */
export function windowEndMonth(goLive: string | null): string | null {
  const t = goLive ? Date.parse(goLive) : NaN;
  return Number.isNaN(t) ? null : new Date(t + WINDOW_DAYS * 86_400_000).toISOString().slice(0, 7);
}

/**
 * thisMonth/prevMonth: the stored StoryPoolMonth rows. facts: the Story rows. Stories with no activity in either month are left out.
 * A story whose window ends this month carries its window totals (month before + this month) even if it had no activity this month.
 */
export function buildStoryInputsV2(month: string, thisMonth: PoolMonthRow[], prevMonth: PoolMonthRow[], facts: Record<string, StoryFacts>): StoryInputV2[] {
  const cur = new Map(thisMonth.map(r => [r.storyId, countersOf(r)]));
  const prev = new Map(prevMonth.map(r => [r.storyId, countersOf(r)]));
  const ids = new Set<string>();
  for (const [id, c] of cur) if (hasActivity(c)) ids.add(id);
  for (const id of prev.keys()) if (windowEndMonth(goLiveOf(facts[id])) === month) ids.add(id);
  return [...ids].sort().map(id => {
    const f = facts[id];
    const goLive = goLiveOf(f);
    const c = cur.get(id) ?? ZERO_MONTH;
    const p = prev.get(id) ?? ZERO_MONTH;
    const endsThisMonth = windowEndMonth(goLive) === month;
    const window: (WindowCounters & { endsThisMonth: boolean }) | undefined = endsThisMonth ? {
      listeners: c.listenersWin + p.listenersWin, ratingsN: c.ratingsNWin + p.ratingsNWin, ratingsSum: c.ratingsSumWin + p.ratingsSumWin,
      commenters: c.commentersWin + p.commentersWin, sharers: c.sharersWin + p.sharersWin, endsThisMonth: true,
    } : undefined;
    return { storyId: id, payeeId: f?.payeeId ?? null, durationSeconds: f?.durationSeconds ?? null, liveAt: goLive, month: c, window };
  });
}
