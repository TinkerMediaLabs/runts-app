// Creator Pool running totals (see specs section 86). A stream of ListenMonth changes (one row per listener, story and month) is
// folded into one small row per story and month (StoryPoolMonth): the qualified listens and the seconds listened.
// Pure logic, no storage. The qualifying rules are the ones in ../listen-report/core.ts, so there is a single definition.
import { qualifiedSittings, type Sittings } from '../listen-report/core';

export type RowImage = { userId?: string; storyId: string; month: string; sittings: Sittings; totalSeconds: number };
export type StreamRecord = { eventName: 'INSERT' | 'MODIFY' | 'REMOVE'; eventID: string; oldImage?: RowImage | null; newImage?: RowImage | null; at?: number };   // at = when DynamoDB recorded the change (epoch ms)
export type Delta = { storyId: string; month: string; qualified: number; seconds: number; listeners?: number; listenersWin?: number };

export const MAX_ITEMS_PER_TRANSACTION = 90;      // DynamoDB allows 100 items in one transaction; one is the "done" marker

const asRow = (img: RowImage | null | undefined) => (img ? { sittings: img.sittings, totalSeconds: img.totalSeconds } : null);

// How a row's change moves the story's totals. REMOVE is ignored on purpose: an account deletion or a row expiring must never
// change a month's totals (the listening happened, and the totals hold no personal data).
export function foldStream(records: StreamRecord[], durationOf: (storyId: string) => number | null | undefined): Delta[] {
  const byKey = new Map<string, Delta>();
  for (const r of records) {
    if (r.eventName === 'REMOVE' || !r.newImage) continue;
    const { storyId, month } = r.newImage;
    if (!storyId || !month) continue;
    const duration = durationOf(storyId);
    const qualified = qualifiedSittings(asRow(r.newImage), duration) - qualifiedSittings(asRow(r.oldImage), duration);
    const seconds = (r.newImage.totalSeconds ?? 0) - (r.oldImage?.totalSeconds ?? 0);
    if (qualified === 0 && seconds === 0) continue;
    const key = `${storyId}#${month}`;
    const d = byKey.get(key) ?? { storyId, month, qualified: 0, seconds: 0 };
    d.qualified += qualified;
    d.seconds += seconds;
    byKey.set(key, d);
  }
  return [...byKey.values()].filter(d => d.qualified !== 0 || d.seconds !== 0).sort((a, b) => (a.storyId + a.month < b.storyId + b.month ? -1 : 1));
}

// Creator Pool formula v2 (specs 102, 102e): DISTINCT qualified listeners. A row counts once it has at least one qualified sitting,
// however many it has (v1 counted up to 3 sittings). `listenersWin` is the part that happened inside the story's 28-day window,
// decided here from the event time (windowEndOf = the end of that window, epoch ms; null/undefined = no window known, so none counts).
export const WINDOW_DAYS = 28;
export const windowEndMs = (s: { liveAt?: string | null; publishedAt?: string | null } | undefined): number | null => {
  const start = Date.parse(s?.liveAt || s?.publishedAt || '');
  return Number.isFinite(start) ? start + WINDOW_DAYS * 24 * 3600 * 1000 : null;
};
export function foldListeners(
  records: StreamRecord[],
  durationOf: (storyId: string) => number | null | undefined,
  windowEndOf: (storyId: string) => number | null | undefined,
): Delta[] {
  const byKey = new Map<string, Delta>();
  for (const r of records) {
    if (r.eventName === 'REMOVE' || !r.newImage) continue;
    const { storyId, month } = r.newImage;
    if (!storyId || !month) continue;
    const duration = durationOf(storyId);
    const was = qualifiedSittings(asRow(r.oldImage), duration) >= 1 ? 1 : 0;
    const now = qualifiedSittings(asRow(r.newImage), duration) >= 1 ? 1 : 0;
    const listeners = now - was;
    if (listeners === 0) continue;
    const end = windowEndOf(storyId);
    const inWindow = end != null && r.at != null && r.at < end;
    const key = `${storyId}#${month}`;
    const d = byKey.get(key) ?? { storyId, month, qualified: 0, seconds: 0, listeners: 0, listenersWin: 0 };
    d.listeners = (d.listeners ?? 0) + listeners;
    if (inWindow) d.listenersWin = (d.listenersWin ?? 0) + listeners;
    byKey.set(key, d);
  }
  return [...byKey.values()];
}

// Listeners who just became qualified (none before, at least one now): their rating, comment and share activity, if any, now counts
// (specs 102e), so the activity totals are reconciled for them after the listener counts are written.
export function newQualifiers(records: StreamRecord[], durationOf: (storyId: string) => number | null | undefined): Array<{ userId: string; storyId: string; month: string }> {
  const seen = new Map<string, { userId: string; storyId: string; month: string }>();
  for (const r of records) {
    if (r.eventName === 'REMOVE' || !r.newImage?.userId) continue;
    const { userId, storyId, month } = r.newImage;
    const d = durationOf(storyId);
    if (qualifiedSittings(asRow(r.oldImage), d) >= 1 || qualifiedSittings(asRow(r.newImage), d) < 1) continue;
    seen.set(`${userId}#${storyId}#${month}`, { userId, storyId, month });
  }
  return [...seen.values()];
}

// The v1 totals and the v2 listener counts for the same story and month, as one list of changes (sorted, so a retried batch splits the same way).
export function combineDeltas(a: Delta[], b: Delta[]): Delta[] {
  const byKey = new Map<string, Delta>();
  for (const d of [...a, ...b]) {
    const key = `${d.storyId}#${d.month}`;
    const t = byKey.get(key) ?? { storyId: d.storyId, month: d.month, qualified: 0, seconds: 0, listeners: 0, listenersWin: 0 };
    t.qualified += d.qualified; t.seconds += d.seconds;
    t.listeners = (t.listeners ?? 0) + (d.listeners ?? 0); t.listenersWin = (t.listenersWin ?? 0) + (d.listenersWin ?? 0);
    byKey.set(key, t);
  }
  return [...byKey.values()]
    .filter(d => d.qualified !== 0 || d.seconds !== 0 || d.listeners !== 0 || d.listenersWin !== 0)
    .sort((x, y) => (x.storyId + x.month < y.storyId + y.month ? -1 : 1));
}

export const rowId = (d: { storyId: string; month: string }) => `${d.storyId}#${d.month}`;

// The same batch always splits the same way (the deltas are sorted), so a retried batch produces the same chunks and markers.
export function chunk<T>(items: T[], size = MAX_ITEMS_PER_TRANSACTION): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// One "done" marker per chunk: the first stream record's id in the batch plus the chunk number. Written in the same transaction as the
// totals, so either both happen or neither, and a retry of the same batch finds the marker and skips.
export const markerId = (firstEventId: string, chunkIndex: number) => `${firstEventId}#${chunkIndex}`;

// A stream image (already unmarshalled from DynamoDB) as a RowImage, or null when it is not a usable ListenMonth row.
export function parseImage(item: any): RowImage | null {
  if (!item || typeof item.storyId !== 'string' || typeof item.month !== 'string') return null;
  let sittings: Sittings = {};
  try { const j = JSON.parse(typeof item.sittings === 'string' ? item.sittings : '{}'); if (j && typeof j === 'object') sittings = j; } catch { /* damaged: count nothing */ }
  const clean: Sittings = {};
  for (const [k, v] of Object.entries(sittings)) if (Number.isFinite(v) && (v as number) > 0) clean[k] = v as number;
  return { userId: typeof item.userId === 'string' ? item.userId : undefined, storyId: item.storyId, month: item.month, sittings: clean, totalSeconds: Number(item.totalSeconds ?? 0) || 0 };
}
