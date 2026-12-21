import { buildStoryInputsV2, windowEndMonth, previousMonth, goLiveOf, type PoolMonthRow, type StoryFacts } from '../../amplify/functions/creator-pool/inputs2';
import { computePoolV2 } from '../../amplify/functions/creator-pool/core2';

const facts = (liveAt: string | null, extra: Partial<StoryFacts> = {}): StoryFacts => ({ payeeId: 'p1', durationSeconds: 900, liveAt, publishedAt: null, ...extra });
const row = (storyId: string, o: Partial<PoolMonthRow> = {}): PoolMonthRow => ({ storyId, ...o });

describe('windows', () => {
  it('a 28-day window belongs to the month it ends in (UTC)', () => {
    expect(windowEndMonth('2026-11-03T00:00:00.000Z')).toBe('2026-12');      // ends 1 Dec
    expect(windowEndMonth('2026-11-02T23:59:59.000Z')).toBe('2026-11');      // ends 30 Nov
    expect(windowEndMonth('2026-12-04T00:00:00.000Z')).toBe('2027-01');
    expect(windowEndMonth(null)).toBeNull();
    expect(windowEndMonth('nonsense')).toBeNull();
  });
  it('falls back to publishedAt when liveAt is missing', () => {
    expect(goLiveOf({ payeeId: null, durationSeconds: null, liveAt: null, publishedAt: '2026-11-10T00:00:00.000Z' })).toBe('2026-11-10T00:00:00.000Z');
  });
  it('previous month crosses the year', () => { expect(previousMonth('2027-01')).toBe('2026-12'); expect(previousMonth('2026-12')).toBe('2026-11'); });
});

describe('buildStoryInputsV2', () => {
  const cur = [row('a', { listeners: 12, listenersWin: 4, ratingsN: 3, ratingsSum: 24, ratingsNWin: 1, ratingsSumWin: 8 }), row('quiet'), row('old', { listeners: 5 })];
  const prev = [row('a', { listenersWin: 8, ratingsNWin: 2, ratingsSumWin: 15, commentersWin: 2, sharersWin: 1 }), row('b', { listenersWin: 20, ratingsNWin: 6, ratingsSumWin: 48 })];
  const f = { a: facts('2026-11-10T12:00:00.000Z'), b: facts('2026-11-20T12:00:00.000Z'), quiet: facts('2026-11-01T00:00:00.000Z'), old: facts('2026-01-01T00:00:00.000Z') };
  const out = buildStoryInputsV2('2026-12', cur, prev, f);
  it('sums window counters of the month before and this month for stories whose window ends this month', () => {
    const a = out.find(s => s.storyId === 'a')!;
    expect(a.window).toEqual({ listeners: 12, ratingsN: 3, ratingsSum: 23, commenters: 2, sharers: 1, endsThisMonth: true });
    expect(a.month.listeners).toBe(12);
  });
  it('a story with activity only last month still gets its window (it may qualify for New-story payments)', () => {
    const b = out.find(s => s.storyId === 'b')!;
    expect(b.window?.listeners).toBe(20);
    expect(b.month.listeners).toBe(0);
  });
  it('stories with no activity this month and no window ending are left out; older stories have no window', () => {
    expect(out.find(s => s.storyId === 'quiet')).toBeUndefined();
    expect(out.find(s => s.storyId === 'old')!.window).toBeUndefined();
  });
  it('ignores missing, negative and fractional numbers', () => {
    const o = buildStoryInputsV2('2026-12', [row('x', { listeners: -3, ratingsN: 2.9 as any, ratingsSum: undefined })], [], { x: facts(null) });
    expect(o[0].month.listeners).toBe(0);
    expect(o[0].month.ratingsN).toBe(2);
  });
  it('a story missing from the Story table has no payee, so Runts keeps its Listening money', () => {
    const o = buildStoryInputsV2('2026-12', [row('gone', { listeners: 3 })], [], {});
    expect(o[0].payeeId).toBeNull();
  });
  it('feeds the calculation: a two-month window gets the New-story payment, the money adds up', () => {
    const rows = [row('s1', { listeners: 6, listenersWin: 6, ratingsN: 4, ratingsSum: 32, ratingsNWin: 4, ratingsSumWin: 32 })];
    const prevRows = [row('s1', { listenersWin: 6, ratingsNWin: 2, ratingsSumWin: 16 })];
    const stories = buildStoryInputsV2('2026-12', rows, prevRows, { s1: facts('2026-11-10T00:00:00.000Z') });
    const r = computePoolV2({ netRevenueCents: 100000, stories, payees: [{ payeeId: 'p1', agreementSigned: true, taxOnFile: true, payoutReady: true }] });
    expect(r.lines[0].windowListeners).toBe(12);
    expect(r.lines[0].newStoryCents).toBeGreaterThan(0);
    expect(r.lines[0].amountCents + r.unallocatedCents).toBe(r.poolCents);
  });
});
