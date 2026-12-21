// Creator Pool v2: what a person's activity on one story in one month adds to the running totals (specs 102e).
// Pure logic, no storage. One row per person, story and month (PoolActivityMonth) holds their rating, visible comments and share.
// It counts ONLY when that person qualified as a listener of that story that month. A "ledger" (`counted`) remembers exactly what
// is already inside the totals, so recounting is safe at any time and in any order.
import { qualifiedSittings, type Sittings } from '../listen-report/core';

export type Activity = {
  rating?: number | null; ratedAt?: string | null;
  commentIds?: string[] | null; commentedAt?: string | null;
  shared?: number | null; sharedAt?: string | null;
};
// r = the rating counted (0 = none); the w flags say the activity happened inside the story's 28-day window.
export type Counted = { r: number; rw: 0 | 1; c: 0 | 1; cw: 0 | 1; s: 0 | 1; sw: 0 | 1 };
export const ZERO: Counted = { r: 0, rw: 0, c: 0, cw: 0, s: 0, sw: 0 };

export type CounterDelta = {
  ratingsN: number; ratingsSum: number; ratingsNWin: number; ratingsSumWin: number;
  commenters: number; commentersWin: number; sharers: number; sharersWin: number;
};

export const activityId = (userId: string, storyId: string, month: string) => `${userId}#${storyId}#${month}`;
export const monthOfMs = (ms: number) => new Date(ms).toISOString().slice(0, 7);

const inWindow = (iso: string | null | undefined, windowEnd: number | null | undefined): 0 | 1 => {
  const t = Date.parse(iso ?? '');
  return windowEnd != null && Number.isFinite(t) && t < windowEnd ? 1 : 0;
};

/** True when the person's listening row shows at least one qualified sitting for this story. */
export function isQualified(sittings: Sittings | null | undefined, durationSeconds: number | null | undefined): boolean {
  return qualifiedSittings(sittings ? { sittings, totalSeconds: 0 } as any : null, durationSeconds) >= 1;
}

/** What this row should contribute right now. Nothing unless the person qualified. */
export function contribution(a: Activity | null | undefined, qualified: boolean, windowEnd: number | null | undefined): Counted {
  if (!a || !qualified) return { ...ZERO };
  const r = Number.isFinite(a.rating) && (a.rating as number) >= 1 && (a.rating as number) <= 10 ? Math.round(a.rating as number) : 0;
  const c = (a.commentIds?.length ?? 0) > 0 ? 1 : 0;
  const s = (a.shared ?? 0) > 0 ? 1 : 0;
  return {
    r, rw: r ? inWindow(a.ratedAt, windowEnd) : 0,
    c, cw: c ? inWindow(a.commentedAt, windowEnd) : 0,
    s, sw: s ? inWindow(a.sharedAt, windowEnd) : 0,
  };
}

/** The change to add to StoryPoolMonth to move from what was counted to what should be counted. */
export function ledgerDelta(prev: Counted, next: Counted): CounterDelta {
  const n = (c: Counted) => (c.r > 0 ? 1 : 0);
  return {
    ratingsN: n(next) - n(prev),
    ratingsSum: next.r - prev.r,
    ratingsNWin: (n(next) && next.rw ? 1 : 0) - (n(prev) && prev.rw ? 1 : 0),
    ratingsSumWin: (next.rw ? next.r : 0) - (prev.rw ? prev.r : 0),
    commenters: next.c - prev.c,
    commentersWin: (next.c && next.cw ? 1 : 0) - (prev.c && prev.cw ? 1 : 0),
    sharers: next.s - prev.s,
    sharersWin: (next.s && next.sw ? 1 : 0) - (prev.s && prev.sw ? 1 : 0),
  };
}
export const isZeroDelta = (d: CounterDelta) => Object.values(d).every(v => v === 0);
export const sameCounted = (a: Counted, b: Counted) => JSON.stringify(a) === JSON.stringify(b);

export function parseCounted(s: unknown): Counted {
  try {
    const j = JSON.parse(typeof s === 'string' ? s : '{}');
    return {
      r: Number(j.r) > 0 ? Number(j.r) : 0, rw: j.rw ? 1 : 0, c: j.c ? 1 : 0, cw: j.cw ? 1 : 0, s: j.s ? 1 : 0, sw: j.sw ? 1 : 0,
    };
  } catch { return { ...ZERO }; }
}

// ── turning stream events into activity changes ──────────────────────────────────────────────────

export type ActivityChange =
  | { kind: 'rating'; userId: string; storyId: string; month: string; at: string; rating: number }
  | { kind: 'comment'; op: 'add' | 'remove'; userId: string; storyId: string; month: string; at: string; commentId: string };

type Rec = { eventName: string; at: number; oldImage?: any; newImage?: any };

/** A rating row changed. Only a new or different rating is activity (INSERT, or MODIFY with another value); REMOVE is ignored. */
export function ratingChange(r: Rec): ActivityChange | null {
  if (r.eventName === 'REMOVE' || !r.newImage) return null;
  const n = r.newImage;
  if (!n.userId || !n.storyId || !Number.isFinite(n.rating)) return null;
  if (r.eventName === 'MODIFY' && r.oldImage && r.oldImage.rating === n.rating) return null;
  return { kind: 'rating', userId: n.userId, storyId: n.storyId, month: monthOfMs(r.at), at: new Date(r.at).toISOString(), rating: n.rating };
}

const visible = (c: any) => !c?.hiddenAt;

/** A comment changed. Visible comments count; hiding takes one away; restoring gives it back; REMOVE (account deletion, moderator delete) is ignored. */
export function commentChange(r: Rec): ActivityChange | null {
  if (r.eventName === 'REMOVE') return null;
  const n = r.newImage;
  if (!n?.id || !n.userId || !n.storyId) return null;
  const when = Date.parse(n.createdAt ?? '');
  const t = Number.isFinite(when) ? when : r.at;
  const base = { kind: 'comment' as const, userId: n.userId, storyId: n.storyId, month: monthOfMs(t), at: new Date(t).toISOString(), commentId: n.id };
  if (r.eventName === 'INSERT') return visible(n) ? { ...base, op: 'add' } : null;
  if (r.eventName === 'MODIFY') {
    const was = visible(r.oldImage), now = visible(n);
    if (!was && now) return { ...base, op: 'add' };
    if (was && !now) return { ...base, op: 'remove' };
  }
  return null;
}
