// Audit of a month's running totals (specs section 86.8). The pool is calculated from StoryPoolMonth (one small row per story and
// month, kept up to date by pool-aggregator from a stream). This recomputes the same numbers from the raw per-listener rows
// (ListenMonth) and compares. It proves the stream delivered every change exactly once; it does not change anything.
//
// The two directions mean different things and are reported separately:
//   UNDERSTATED  (stored is LOWER than the raw rows say): listening that was not counted. A real problem; fix before approving.
//   OVERSTATED   (stored is HIGHER): expected after an account was deleted or raw rows expired, because the totals deliberately
//                keep listening that already happened. Shown for information. A story whose length was edited since the
//                listening can also differ slightly (the qualifying length depends on the story length).
import { qualifiedSittings } from '../listen-report/core';
import { parseImage } from '../pool-aggregator/core';

export type StoryTotals = { qualified: number; seconds: number };
export type StoryDiff = { storyId: string; storedQualified: number; recomputedQualified: number; storedSeconds: number; recomputedSeconds: number };
export type AuditReport = {
  month: string;
  ok: boolean;
  rowsScanned: number;
  storiesChecked: number;
  stored: StoryTotals;
  recomputed: StoryTotals;
  understated: { count: number; items: StoryDiff[] };
  overstated: { count: number; items: StoryDiff[] };
};

export const AUDIT_LIST_LIMIT = 50;

// Adds raw ListenMonth items (as stored) to the per-story totals. Items that are not usable rows, or are for another month, count nothing.
export function foldRawItems(into: Map<string, StoryTotals>, items: any[], month: string, durationOf: (storyId: string) => number | null | undefined): number {
  let used = 0;
  for (const item of items) {
    const row = parseImage(item);
    if (!row || row.month !== month) continue;
    used++;
    const t = into.get(row.storyId) ?? { qualified: 0, seconds: 0 };
    t.qualified += qualifiedSittings({ sittings: row.sittings, totalSeconds: row.totalSeconds }, durationOf(row.storyId));
    t.seconds += row.totalSeconds;
    into.set(row.storyId, t);
  }
  return used;
}

export function compareTotals(month: string, recomputed: Map<string, StoryTotals>, stored: Map<string, StoryTotals>, rowsScanned: number): AuditReport {
  const sum = (m: Map<string, StoryTotals>): StoryTotals => { let q = 0, s = 0; for (const t of m.values()) { q += t.qualified; s += t.seconds; } return { qualified: q, seconds: s }; };
  const ids = [...new Set([...recomputed.keys(), ...stored.keys()])].sort();
  const under: StoryDiff[] = [], over: StoryDiff[] = [];
  for (const storyId of ids) {
    const r = recomputed.get(storyId) ?? { qualified: 0, seconds: 0 };
    const s = stored.get(storyId) ?? { qualified: 0, seconds: 0 };
    if (r.qualified === s.qualified && r.seconds === s.seconds) continue;
    const diff: StoryDiff = { storyId, storedQualified: s.qualified, recomputedQualified: r.qualified, storedSeconds: s.seconds, recomputedSeconds: r.seconds };
    if (r.qualified > s.qualified || r.seconds > s.seconds) under.push(diff);
    if (r.qualified < s.qualified || r.seconds < s.seconds) over.push(diff);
  }
  return {
    month, ok: under.length === 0, rowsScanned, storiesChecked: ids.length,
    stored: sum(stored), recomputed: sum(recomputed),
    understated: { count: under.length, items: under.slice(0, AUDIT_LIST_LIMIT) },
    overstated: { count: over.length, items: over.slice(0, AUDIT_LIST_LIMIT) },
  };
}
