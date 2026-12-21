import { compareCounters, foldActivity, foldListenerRows, type ActivityRow } from '../../amplify/functions/creator-pool/audit2';

const MONTH = '2026-12';
const live = '2026-12-01T00:00:00.000Z';            // its 28 days run to 29 Dec
const facts = () => ({ durationSeconds: 3600, liveAt: live });
const listenRow = (userId: string, storyId: string, sittings: Record<string, number>, month = MONTH) =>
  ({ id: `${userId}#${storyId}#${month}`, storyId, month, sittings: JSON.stringify(sittings), totalSeconds: Object.values(sittings).reduce((a, b) => a + b, 0) });
const act = (userId: string, storyId: string, o: Partial<ActivityRow> = {}): ActivityRow => ({ id: `${userId}#${storyId}#${MONTH}`, storyId, ...o });

describe('foldListenerRows', () => {
  it('counts a person once per story however many qualified sittings, and ignores unqualified ones', () => {
    const listeners = new Map<string, number>(); const ids = new Set<string>();
    const n = foldListenerRows(listeners, ids, new Set(['u1#s1#2026-12']), [
      listenRow('u1', 's1', { aaaaaaaa: 400, bbbbbbbb: 500 }), listenRow('u2', 's1', { aaaaaaaa: 400 }), listenRow('u3', 's1', { aaaaaaaa: 30 }),
      listenRow('u4', 's2', { aaaaaaaa: 400 }, '2026-11'),
    ], MONTH, () => 3600);
    expect(n).toBe(2);
    expect(listeners.get('s1')).toBe(2);
    expect([...ids]).toEqual(['u1#s1#2026-12']);
  });
  it('a short story qualifies at 20% of its length', () => {
    const listeners = new Map<string, number>();
    foldListenerRows(listeners, new Set(), new Set(), [listenRow('u1', 's1', { aaaaaaaa: 130 })], MONTH, () => 600);   // 20% of 600 s = 120 s
    expect(listeners.get('s1')).toBe(1);
  });
});

describe('foldActivity', () => {
  it('counts activity only for people who qualified, with the first-28-days flags', () => {
    const rows = [
      act('u1', 's1', { rating: 8, ratedAt: '2026-12-05T00:00:00.000Z', commentIds: ['c1'], commentedAt: '2026-12-06T00:00:00.000Z', shared: 1, sharedAt: '2027-01-02T00:00:00.000Z' }),
      act('u2', 's1', { rating: 9, ratedAt: '2026-12-05T00:00:00.000Z' }),                     // did not qualify: nothing counts
    ];
    const { byStory } = foldActivity(rows, new Set(['u1#s1#2026-12']), facts);
    expect(byStory.get('s1')).toMatchObject({ ratingsN: 1, ratingsSum: 8, ratingsNWin: 1, ratingsSumWin: 8, commenters: 1, commentersWin: 1, sharers: 1, sharersWin: 0 });
  });
  it('flags a row whose ledger disagrees with the recount (drift), and not one that agrees', () => {
    const agree = act('u1', 's1', { rating: 8, ratedAt: '2026-12-05T00:00:00.000Z', counted: JSON.stringify({ r: 8, rw: 1, c: 0, cw: 0, s: 0, sw: 0 }) });
    const stale = act('u2', 's1', { rating: 6, ratedAt: '2026-12-05T00:00:00.000Z', counted: JSON.stringify({ r: 0, rw: 0, c: 0, cw: 0, s: 0, sw: 0 }) });
    expect(foldActivity([agree], new Set(['u1#s1#2026-12']), facts).drift).toBe(0);
    expect(foldActivity([stale], new Set(['u2#s1#2026-12']), facts).drift).toBe(1);
  });
  it('a hidden comment (no ids left) counts nothing', () => {
    const { byStory } = foldActivity([act('u1', 's1', { commentIds: [], commentedAt: '2026-12-06T00:00:00.000Z' })], new Set(['u1#s1#2026-12']), facts);
    expect(byStory.get('s1')?.commenters).toBe(0);
  });
});

describe('compareCounters', () => {
  const meta = { activityRows: 1, listenerRowsQualified: 1, drift: 0 };
  const recomputedActivity = new Map([['s1', { listeners: 0, ratingsN: 1, ratingsSum: 8, ratingsNWin: 1, ratingsSumWin: 8, commenters: 0, commentersWin: 0, sharers: 0, sharersWin: 0 }]]);
  it('is clean when the stored counters equal the recount', () => {
    const r = compareCounters(new Map([['s1', 1]]), recomputedActivity, [{ storyId: 's1', listeners: 1, ratingsN: 1, ratingsSum: 8, ratingsNWin: 1, ratingsSumWin: 8 }], meta);
    expect(r).toMatchObject({ ok: true, storiesChecked: 1, understated: { count: 0 }, overstated: { count: 0 } });
  });
  it('lower stored counters are a problem (not counted); higher ones are information', () => {
    const low = compareCounters(new Map([['s1', 1]]), recomputedActivity, [{ storyId: 's1', listeners: 1 }], meta);
    expect(low.ok).toBe(false);
    expect(low.understated.items.map(d => d.field).sort()).toEqual(['ratingsN', 'ratingsNWin', 'ratingsSum', 'ratingsSumWin']);
    const high = compareCounters(new Map(), new Map(), [{ storyId: 's9', listeners: 3, sharers: 1 }], meta);
    expect(high.ok).toBe(true);
    expect(high.overstated.count).toBe(1);
    expect(high.overstated.items).toEqual([{ storyId: 's9', field: 'listeners', stored: 3, recomputed: 0 }, { storyId: 's9', field: 'sharers', stored: 1, recomputed: 0 }]);
  });
  it('lists at most 50 differences but counts every story', () => {
    const stored = Array.from({ length: 80 }, (_, i) => ({ storyId: `s${String(i).padStart(2, '0')}`, listeners: 5 }));
    const r = compareCounters(new Map(), new Map(), stored, meta);
    expect(r.overstated.count).toBe(80);
    expect(r.overstated.items).toHaveLength(50);
  });
});
