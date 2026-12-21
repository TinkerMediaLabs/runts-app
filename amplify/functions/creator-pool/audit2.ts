// Audit of the formula-2 counters (specs 102h). The month's points come from StoryPoolMonth counters written by three streams:
// distinct qualified listeners (pool-aggregator) and ratings, comments and shares (pool-activity, share-log). This recounts them
// from the stored facts and compares, like audit.ts does for the original counters. It changes nothing.
//   listeners  : rows of the raw listening table (ListenMonth) with at least one qualified sitting.
//   activity   : every person's activity row (PoolActivityMonth: rating, comments, share) counted ONLY when that person has a qualified
//                listening row for the story, with the first-28-days flags worked out from the story's go-live. The ledger kept on each
//                row (`counted`) must agree with that recount too; a row that disagrees is "drift" (it fixes itself the next time the
//                person's activity or listening changes, but it should be looked at).
// Same meaning of the two directions as audit.ts: UNDERSTATED (stored lower: activity not counted, fix before approving) and
// OVERSTATED (stored higher: expected after account deletions, because totals deliberately keep what already happened).
import { qualifiedSittings } from '../listen-report/core';
import { contribution, parseCounted, sameCounted, type Activity, type Counted } from '../pool-activity/core';
import { windowEndMs } from '../pool-aggregator/core';
import type { MonthCounters } from './core2';

export type ActivityRow = {
  id: string; storyId: string; rating?: number | null; ratedAt?: string | null; commentIds?: string[] | null; commentedAt?: string | null;
  shared?: number | null; sharedAt?: string | null; counted?: string | null;
};
export type StoryFacts2 = { durationSeconds?: number | null; liveAt?: string | null; publishedAt?: string | null };

export const FIELDS = ['listeners', 'ratingsN', 'ratingsSum', 'ratingsNWin', 'ratingsSumWin', 'commenters', 'commentersWin', 'sharers', 'sharersWin'] as const;
export type Field = typeof FIELDS[number];
export type Counts = Record<Field, number>;
export const zeroCounts = (): Counts => ({ listeners: 0, ratingsN: 0, ratingsSum: 0, ratingsNWin: 0, ratingsSumWin: 0, commenters: 0, commentersWin: 0, sharers: 0, sharersWin: 0 });
export const AUDIT2_LIST_LIMIT = 50;

export type Diff2 = { storyId: string; field: Field; stored: number; recomputed: number };
export type Audit2Report = {
  ok: boolean; activityRows: number; listenerRowsQualified: number; storiesChecked: number; ledgerDrift: number;
  understated: { count: number; items: Diff2[] }; overstated: { count: number; items: Diff2[] };
};

/** Adds one page of raw listening rows: counts qualified listeners per story, and notes which of the people with activity qualified. */
export function foldListenerRows(
  listeners: Map<string, number>, qualifiedIds: Set<string>, wantedIds: Set<string>,
  items: any[], month: string, durationOf: (storyId: string) => number | null | undefined,
): number {
  let qualified = 0;
  for (const it of items) {
    if (it?.month !== month || typeof it.storyId !== 'string') continue;
    let sittings: Record<string, number> = {};
    try { sittings = typeof it.sittings === 'string' ? JSON.parse(it.sittings) : (it.sittings ?? {}); } catch { sittings = {}; }
    if (qualifiedSittings({ sittings, totalSeconds: Number(it.totalSeconds ?? 0) }, durationOf(it.storyId)) < 1) continue;
    qualified++;
    listeners.set(it.storyId, (listeners.get(it.storyId) ?? 0) + 1);
    if (typeof it.id === 'string' && wantedIds.has(it.id)) qualifiedIds.add(it.id);
  }
  return qualified;
}

/** What the activity rows should add up to, per story, given who qualified. Also counts rows whose ledger disagrees. */
export function foldActivity(rows: ActivityRow[], qualifiedIds: Set<string>, facts: (storyId: string) => StoryFacts2 | undefined): { byStory: Map<string, Counts>; drift: number } {
  const byStory = new Map<string, Counts>();
  let drift = 0;
  for (const r of rows) {
    const f = facts(r.storyId);
    const a: Activity = { rating: r.rating ?? null, ratedAt: r.ratedAt, commentIds: r.commentIds ?? [], commentedAt: r.commentedAt, shared: r.shared ?? null, sharedAt: r.sharedAt };
    const c: Counted = contribution(a, qualifiedIds.has(r.id), windowEndMs(f));
    if (!sameCounted(parseCounted(r.counted), c)) drift++;
    const t = byStory.get(r.storyId) ?? zeroCounts();
    if (c.r > 0) { t.ratingsN++; t.ratingsSum += c.r; if (c.rw) { t.ratingsNWin++; t.ratingsSumWin += c.r; } }
    if (c.c) { t.commenters++; if (c.cw) t.commentersWin++; }
    if (c.s) { t.sharers++; if (c.sw) t.sharersWin++; }
    byStory.set(r.storyId, t);
  }
  return { byStory, drift };
}

export function compareCounters(
  recomputedListeners: Map<string, number>, recomputedActivity: Map<string, Counts>, stored: Array<{ storyId: string } & Partial<MonthCounters>>,
  meta: { activityRows: number; listenerRowsQualified: number; drift: number },
): Audit2Report {
  const storedBy = new Map<string, Counts>();
  for (const s of stored) {
    const c = zeroCounts();
    for (const f of FIELDS) c[f] = Math.max(0, Number((s as any)[f] ?? 0)) || 0;
    storedBy.set(s.storyId, c);
  }
  const ids = [...new Set([...recomputedListeners.keys(), ...recomputedActivity.keys(), ...storedBy.keys()])].sort();
  const under: Diff2[] = [], over: Diff2[] = [];
  let underCount = 0, overCount = 0;
  for (const storyId of ids) {
    const re = { ...(recomputedActivity.get(storyId) ?? zeroCounts()), listeners: recomputedListeners.get(storyId) ?? 0 };
    const st = storedBy.get(storyId) ?? zeroCounts();
    let u = false, o = false;
    for (const field of FIELDS) {
      if (re[field] === st[field]) continue;
      const d: Diff2 = { storyId, field, stored: st[field], recomputed: re[field] };
      if (re[field] > st[field]) { u = true; if (under.length < AUDIT2_LIST_LIMIT) under.push(d); } else { o = true; if (over.length < AUDIT2_LIST_LIMIT) over.push(d); }
    }
    if (u) underCount++;
    if (o) overCount++;
  }
  return {
    ok: underCount === 0, activityRows: meta.activityRows, listenerRowsQualified: meta.listenerRowsQualified, storiesChecked: ids.length, ledgerDrift: meta.drift,
    understated: { count: underCount, items: under }, overstated: { count: overCount, items: over },
  };
}
