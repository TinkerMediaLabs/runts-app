// Creator Pool running totals (see specs section 86). A stream of ListenMonth changes (one row per listener, story and month) is
// folded into one small row per story and month (StoryPoolMonth): the qualified listens and the seconds listened.
// Pure logic, no storage. The qualifying rules are the ones in ../listen-report/core.ts, so there is a single definition.
import { qualifiedSittings, type Sittings } from '../listen-report/core';

export type RowImage = { storyId: string; month: string; sittings: Sittings; totalSeconds: number };
export type StreamRecord = { eventName: 'INSERT' | 'MODIFY' | 'REMOVE'; eventID: string; oldImage?: RowImage | null; newImage?: RowImage | null };
export type Delta = { storyId: string; month: string; qualified: number; seconds: number };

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
  return { storyId: item.storyId, month: item.month, sittings: clean, totalSeconds: Number(item.totalSeconds ?? 0) || 0 };
}
