// The free story rule. Every story is Premium; a free signed-in person gets ONE story, then waits for the next.
// Pure logic (no AWS calls, no network) so it can be unit tested; the handlers supply the real reads and writes.
//
//  - A person has one record. It holds the free story they last started and when.
//  - Their free story stays playable until they finish it, even after the wait is over, until they start another.
//  - The next free story opens `intervalDays` after the last one was STARTED (so the unlock time is known up
//    front and a reminder can be scheduled). The interval is read when asked, so changing it applies at once.
//  - A start is made when the person presses play (the server signs the audio and records it in one step). If they
//    leave inside the first minute the app asks to release it, which gives the slot back. Release is capped, so a
//    modified app cannot use it to collect free stories.

export const DEFAULT_INTERVAL_DAYS = 5;
export const MIN_INTERVAL_DAYS = 1;
export const MAX_INTERVAL_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const RELEASE_WINDOW_MS = 5 * 60 * 1000;    // a start can only be released this soon after it was made
export const MAX_RELEASES = 3;                      // releases allowed per RELEASE_RESET_MS
export const RELEASE_RESET_MS = DAY_MS;

export type FreeRecord = {
  storyId?: string | null;
  audioPath?: string | null;
  startedAt?: number | null;      // ms since epoch; 0 or missing = no story started
  finishedAt?: number | null;
  releaseCount?: number | null;
  lastReleaseAt?: number | null;
} | null | undefined;

export type Access =
  | { kind: 'active' }                       // this is their free story: sign it
  | { kind: 'start' }                        // their slot is open: starting this story uses it
  | { kind: 'locked'; nextFreeAt: number };  // Premium only until nextFreeAt

// The AppSetting 'freeStoryIntervalDays'. Anything missing or silly falls back to the default, and the value is kept in range.
export function parseIntervalDays(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_INTERVAL_DAYS;
  return Math.min(MAX_INTERVAL_DAYS, Math.max(MIN_INTERVAL_DAYS, n));
}

export const hasStarted = (r: FreeRecord): boolean => !!r && !!r.storyId && (r.startedAt ?? 0) > 0;

/** When the next free story opens, or 0 when it is open now (nothing started yet). */
export function nextFreeAt(r: FreeRecord, intervalDays: number): number {
  return hasStarted(r) ? (r!.startedAt as number) + intervalDays * DAY_MS : 0;
}

export const slotOpen = (r: FreeRecord, now: number, intervalDays: number): boolean => now >= nextFreeAt(r, intervalDays);

/** The story they can still play for free: started and not finished. */
export function activeStoryId(r: FreeRecord): string | null {
  return hasStarted(r) && !r!.finishedAt ? (r!.storyId as string) : null;
}

export function decideAccess(r: FreeRecord, audioPath: string, now: number, intervalDays: number): Access {
  if (hasStarted(r) && !r!.finishedAt && r!.audioPath === audioPath) return { kind: 'active' };
  if (slotOpen(r, now, intervalDays)) return { kind: 'start' };
  return { kind: 'locked', nextFreeAt: nextFreeAt(r, intervalDays) };
}

export function startRecord(r: FreeRecord, storyId: string, audioPath: string, now: number): NonNullable<FreeRecord> {
  return {
    storyId, audioPath, startedAt: now, finishedAt: null,
    releaseCount: r?.releaseCount ?? 0, lastReleaseAt: r?.lastReleaseAt ?? 0,
  };
}

/** Marks the free story finished. Only the story they actually have; anything else changes nothing. */
export function finishRecord(r: FreeRecord, storyId: string, now: number): FreeRecord {
  if (!hasStarted(r) || r!.storyId !== storyId || r!.finishedAt) return r;
  return { ...r!, finishedAt: now };
}

/** Gives the slot back when they left inside the first minute. Allowed only just after the start and only a few times a day. */
export function releaseRecord(r: FreeRecord, storyId: string, now: number): { ok: boolean; record: FreeRecord } {
  if (!hasStarted(r) || r!.storyId !== storyId || r!.finishedAt) return { ok: false, record: r };
  if (now - (r!.startedAt as number) > RELEASE_WINDOW_MS) return { ok: false, record: r };
  const recent = now - (r!.lastReleaseAt ?? 0) < RELEASE_RESET_MS;
  const count = recent ? (r!.releaseCount ?? 0) : 0;
  if (count >= MAX_RELEASES) return { ok: false, record: r };
  return { ok: true, record: { storyId: null, audioPath: null, startedAt: 0, finishedAt: null, releaseCount: count + 1, lastReleaseAt: now } };
}

export type FreeStatus = { slotOpen: boolean; activeStoryId: string | null; nextFreeAt: number; intervalDays: number };
export function statusOf(r: FreeRecord, now: number, intervalDays: number): FreeStatus {
  return { slotOpen: slotOpen(r, now, intervalDays), activeStoryId: activeStoryId(r), nextFreeAt: nextFreeAt(r, intervalDays), intervalDays };
}
