// The listening record: the facts the Creator Pool is calculated from (see specs 85.1).
// Pure logic, no storage. The app reports SITTINGS: a sitting is one stretch of listening to a story (a new one starts
// after a 30 minute gap, decided by the app). A report says "this sitting has now played `seconds` in total", so a
// resend or a retry never double counts (the highest value wins). The rules that decide what is paid (the qualifying
// length, the cap of 3 per story per month) are applied here in `qualifiedSittings` but only when the month is
// calculated, never when a report arrives, so a rule change needs no new data.

export const MAX_SITTING_SECONDS = 12 * 3600;      // one sitting cannot have played more than this
export const MAX_DAY_SECONDS = 16 * 3600;          // one person cannot have listened more than this in a day (all stories)
export const MAX_SITTINGS_PER_STORY_MONTH = 20;    // a story never needs more than a handful; more is noise or abuse
export const QUALIFY_SECONDS = 5 * 60;             // 5 minutes ...
export const QUALIFY_FRACTION = 0.2;               // ... or 20% of the story, whichever comes first
export const MAX_QUALIFIED_PER_STORY_MONTH = 3;    // owner decision: repeat listens by one listener count up to 3 a month

export type Sittings = Record<string, number>;
export type ListenRow = { sittings: Sittings; totalSeconds: number };
export type Report = { sittingId: unknown; seconds: unknown };

const SITTING_ID = /^[A-Za-z0-9_-]{8,40}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);   // never used as object keys

export const emptyRow = (): ListenRow => ({ sittings: {}, totalSeconds: 0 });

export type Applied =
  | { ok: false; reason: 'bad-report' | 'too-many-sittings' | 'day-full' }
  | { ok: true; row: ListenRow; added: number };

// Folds one report into the month row. `dayUsed` is how many seconds this person has already had counted today
// (all stories); the result's `added` is what to add to that day's budget (0 when the report taught us nothing new).
export function applyReport(row: ListenRow | null, report: Report, dayUsed: number): Applied {
  const id = report.sittingId;
  const raw = Number(report.seconds);
  if (typeof id !== 'string' || !SITTING_ID.test(id) || RESERVED.has(id)) return { ok: false, reason: 'bad-report' };
  if (!Number.isFinite(raw) || raw < 1) return { ok: false, reason: 'bad-report' };
  const seconds = Math.min(Math.floor(raw), MAX_SITTING_SECONDS);

  const current = row ?? emptyRow();
  const known = Object.prototype.hasOwnProperty.call(current.sittings, id);
  if (!known && Object.keys(current.sittings).length >= MAX_SITTINGS_PER_STORY_MONTH) return { ok: false, reason: 'too-many-sittings' };

  const before = known ? current.sittings[id] : 0;
  if (seconds <= before) return { ok: true, row: current, added: 0 };      // an older or repeated report: nothing new

  const room = Math.max(0, MAX_DAY_SECONDS - Math.max(0, dayUsed));
  const added = Math.min(seconds - before, room);
  if (added <= 0) return { ok: false, reason: 'day-full' };

  const sittings = { ...current.sittings, [id]: before + added };
  return { ok: true, row: { sittings, totalSeconds: current.totalSeconds + added }, added };
}

// Seconds a sitting must reach to count: 5 minutes, or 20% of the story if that is shorter.
export function qualifyingSeconds(durationSeconds: number | null | undefined): number {
  const d = Number(durationSeconds);
  if (!Number.isFinite(d) || d <= 0) return QUALIFY_SECONDS;
  return Math.max(1, Math.min(QUALIFY_SECONDS, Math.ceil(d * QUALIFY_FRACTION)));
}

// How many sittings of this listener count for this story this month (never more than the cap).
export function qualifiedSittings(row: ListenRow | null, durationSeconds: number | null | undefined): number {
  if (!row) return 0;
  const need = qualifyingSeconds(durationSeconds);
  const n = Object.values(row.sittings).filter(s => s >= need).length;
  return Math.min(n, MAX_QUALIFIED_PER_STORY_MONTH);
}

// ids used as keys: the month in UTC ("2026-12") and the day ("2026-12-12")
export const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const monthRowId = (userId: string, storyId: string, month: string) => `${userId}#${storyId}#${month}`;
export const dayRowId = (userId: string, day: string) => `${userId}#${day}`;

// When a raw ListenMonth row may be deleted by the table itself (epoch seconds): the start of the month, 14 months later.
// Long enough for disputes and audits; the running totals (StoryPoolMonth) are what the payout is calculated from.
export const RETENTION_MONTHS = 14;
export function monthExpiry(month: string): number {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error('bad month');
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1 + RETENTION_MONTHS, 1) / 1000);
}
