import { contribution, ledgerDelta, ZERO, parseCounted, ratingChange, commentChange, isQualified, activityId, monthOfMs, sameCounted, isZeroDelta, type Counted } from '../../amplify/functions/pool-activity/core';

const DAY = 24 * 3600 * 1000;
const T0 = Date.parse('2026-12-21T01:00:00Z');
const END = T0 + 28 * DAY;
const iso = (ms: number) => new Date(ms).toISOString();

describe('contribution', () => {
  it('counts nothing unless the person qualified', () => {
    expect(contribution({ rating: 9, ratedAt: iso(T0), commentIds: ['c'], shared: 1 }, false, END)).toEqual(ZERO);
  });
  it('counts a rating, a comment and a share once each', () => {
    const c = contribution({ rating: 8, ratedAt: iso(T0 + DAY), commentIds: ['a', 'b', 'c'], commentedAt: iso(T0 + DAY), shared: 1, sharedAt: iso(T0 + 2 * DAY) }, true, END);
    expect(c).toEqual({ r: 8, rw: 1, c: 1, cw: 1, s: 1, sw: 1 });
  });
  it('puts activity after the window in the normal bucket', () => {
    const c = contribution({ rating: 6, ratedAt: iso(END + DAY), shared: 1, sharedAt: iso(END) }, true, END);
    expect(c).toMatchObject({ r: 6, rw: 0, s: 1, sw: 0 });
  });
  it('with no window known nothing is in the window', () => {
    expect(contribution({ rating: 5, ratedAt: iso(T0) }, true, null)).toMatchObject({ r: 5, rw: 0 });
  });
  it('ignores a rating outside 1 to 10 and a row with no comments', () => {
    expect(contribution({ rating: 0 }, true, END)).toEqual(ZERO);
    expect(contribution({ rating: 11, commentIds: [] }, true, END)).toEqual(ZERO);
  });
});

describe('ledger', () => {
  const apply = (totals: Record<string, number>, d: Record<string, number>) => { for (const [k, v] of Object.entries(d)) totals[k] = (totals[k] ?? 0) + v; };
  it('first count adds, a changed rating moves the sum, nothing changed adds nothing', () => {
    const a: Counted = { r: 8, rw: 1, c: 0, cw: 0, s: 0, sw: 0 };
    expect(ledgerDelta(ZERO, a)).toMatchObject({ ratingsN: 1, ratingsSum: 8, ratingsNWin: 1, ratingsSumWin: 8 });
    expect(ledgerDelta(a, { ...a, r: 5 })).toMatchObject({ ratingsN: 0, ratingsSum: -3, ratingsNWin: 0, ratingsSumWin: -3 });
    expect(isZeroDelta(ledgerDelta(a, a))).toBe(true);
  });
  it('a hidden comment is taken away, a restored one comes back', () => {
    const on: Counted = { ...ZERO, c: 1, cw: 1 };
    expect(ledgerDelta(on, ZERO)).toMatchObject({ commenters: -1, commentersWin: -1 });
    expect(ledgerDelta(ZERO, on)).toMatchObject({ commenters: 1, commentersWin: 1 });
  });
  it('whatever order things happen in, the totals end at the same place', () => {
    // Steps: rated (earlier), then qualified; or qualified, then rated; the totals after reconciling are the same.
    const rated = { rating: 7, ratedAt: iso(T0 + DAY) };
    const orderA: Counted[] = [contribution(rated, false, END), contribution(rated, true, END)];
    const orderB: Counted[] = [contribution(null, true, END), contribution(rated, true, END)];
    const totalsA: Record<string, number> = {}, totalsB: Record<string, number> = {};
    let prev = ZERO; for (const n of orderA) { apply(totalsA, ledgerDelta(prev, n)); prev = n; }
    prev = ZERO; for (const n of orderB) { apply(totalsB, ledgerDelta(prev, n)); prev = n; }
    expect(totalsA).toEqual(totalsB);
    expect(totalsA.ratingsN).toBe(1);
  });
  it('reconciling again never double counts', () => {
    const n = contribution({ rating: 9, ratedAt: iso(T0) }, true, END);
    const totals: Record<string, number> = {};
    let prev = ZERO;
    for (let i = 0; i < 5; i++) { apply(totals, ledgerDelta(prev, n)); prev = n; }
    expect(totals.ratingsN).toBe(1);
    expect(totals.ratingsSum).toBe(9);
  });
  it('parses a stored ledger and survives damage', () => {
    expect(parseCounted(JSON.stringify({ r: 8, rw: 1, c: 1, cw: 0, s: 0, sw: 0 }))).toEqual({ r: 8, rw: 1, c: 1, cw: 0, s: 0, sw: 0 });
    expect(parseCounted('{broken')).toEqual(ZERO);
    expect(parseCounted(undefined)).toEqual(ZERO);
    expect(sameCounted(ZERO, parseCounted(undefined))).toBe(true);
  });
});

describe('stream events', () => {
  const at = T0 + DAY;
  it('a new rating is activity, in the month of the event', () => {
    const c = ratingChange({ eventName: 'INSERT', at, newImage: { userId: 'u', storyId: 's', rating: 8 } });
    expect(c).toMatchObject({ kind: 'rating', userId: 'u', storyId: 's', month: '2026-12', rating: 8 });
  });
  it('a changed rating is activity; the same rating saved again is not; REMOVE is not', () => {
    expect(ratingChange({ eventName: 'MODIFY', at, oldImage: { userId: 'u', storyId: 's', rating: 8 }, newImage: { userId: 'u', storyId: 's', rating: 6 } })).toMatchObject({ rating: 6 });
    expect(ratingChange({ eventName: 'MODIFY', at, oldImage: { userId: 'u', storyId: 's', rating: 8 }, newImage: { userId: 'u', storyId: 's', rating: 8 } })).toBeNull();
    expect(ratingChange({ eventName: 'REMOVE', at, oldImage: { userId: 'u', storyId: 's', rating: 8 } })).toBeNull();
  });
  it('a comment is counted in the month it was written', () => {
    const c = commentChange({ eventName: 'INSERT', at, newImage: { id: 'c1', userId: 'u', storyId: 's', createdAt: '2026-11-30T23:00:00Z' } });
    expect(c).toMatchObject({ kind: 'comment', op: 'add', month: '2026-11', commentId: 'c1' });
  });
  it('hiding removes it, restoring adds it back, plain edits and REMOVE do nothing', () => {
    const base = { id: 'c1', userId: 'u', storyId: 's', createdAt: '2026-12-22T00:00:00Z' };
    expect(commentChange({ eventName: 'MODIFY', at, oldImage: base, newImage: { ...base, hiddenAt: '2026-12-23T00:00:00Z' } })).toMatchObject({ op: 'remove' });
    expect(commentChange({ eventName: 'MODIFY', at, oldImage: { ...base, hiddenAt: 'x' }, newImage: base })).toMatchObject({ op: 'add' });
    expect(commentChange({ eventName: 'MODIFY', at, oldImage: base, newImage: { ...base, content: 'edited' } })).toBeNull();
    expect(commentChange({ eventName: 'REMOVE', at, oldImage: base })).toBeNull();
  });
  it('a comment that starts hidden is not counted', () => {
    expect(commentChange({ eventName: 'INSERT', at, newImage: { id: 'c', userId: 'u', storyId: 's', hiddenAt: 'x' } })).toBeNull();
  });
});

describe('helpers', () => {
  it('ids and months', () => {
    expect(activityId('u', 's', '2026-12')).toBe('u#s#2026-12');
    expect(monthOfMs(Date.parse('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });
  it('qualified needs one sitting of 5 minutes (or 20%)', () => {
    expect(isQualified({ a: 400 }, 3600)).toBe(true);
    expect(isQualified({ a: 100 }, 3600)).toBe(false);
    expect(isQualified({}, 3600)).toBe(false);
  });
});
