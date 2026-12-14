import { AUDIT_LIST_LIMIT, compareTotals, foldRawItems, type StoryTotals } from '../../amplify/functions/creator-pool/audit';

const item = (storyId: string, sittings: Record<string, number>, month = '2026-11', total?: number) => ({
  storyId, month, sittings: JSON.stringify(sittings), totalSeconds: total ?? Object.values(sittings).reduce((a, b) => a + b, 0),
});
const dur = (m: Record<string, number | null>) => (id: string) => m[id];
const T = (q: number, s: number): StoryTotals => ({ qualified: q, seconds: s });
const maps = (o: Record<string, StoryTotals>) => new Map(Object.entries(o));

describe('foldRawItems', () => {
  it('counts a qualifying sitting and all seconds', () => {
    const into = new Map<string, StoryTotals>();
    const used = foldRawItems(into, [item('a', { s1aaaaaaa: 400, s2aaaaaaa: 100 })], '2026-11', dur({ a: 3600 }));
    expect(used).toBe(1);
    expect(into.get('a')).toEqual({ qualified: 1, seconds: 500 });
  });
  it('adds the rows of different listeners of the same story', () => {
    const into = new Map<string, StoryTotals>();
    foldRawItems(into, [item('a', { s1aaaaaaa: 400 }), item('a', { s1bbbbbbb: 400 })], '2026-11', dur({ a: 3600 }));
    expect(into.get('a')).toEqual({ qualified: 2, seconds: 800 });
  });
  it('caps one listener at 3 qualified sittings, like the running totals', () => {
    const into = new Map<string, StoryTotals>();
    foldRawItems(into, [item('a', { s1aaaaaaa: 400, s2aaaaaaa: 400, s3aaaaaaa: 400, s4aaaaaaa: 400 })], '2026-11', dur({ a: 3600 }));
    expect(into.get('a')?.qualified).toBe(3);
    expect(into.get('a')?.seconds).toBe(1600);
  });
  it('uses 20% of a short story as the qualifying length', () => {
    const into = new Map<string, StoryTotals>();
    foldRawItems(into, [item('short', { s1aaaaaaa: 130 })], '2026-11', dur({ short: 600 }));   // 20% of 600 = 120
    expect(into.get('short')?.qualified).toBe(1);
  });
  it('falls back to 5 minutes when the length is unknown', () => {
    const into = new Map<string, StoryTotals>();
    foldRawItems(into, [item('gone', { s1aaaaaaa: 299 }), item('gone', { s1bbbbbbb: 300 })], '2026-11', dur({ gone: null }));
    expect(into.get('gone')?.qualified).toBe(1);
  });
  it('ignores other months, damaged rows and rows with no story', () => {
    const into = new Map<string, StoryTotals>();
    const used = foldRawItems(into, [item('a', { s1aaaaaaa: 400 }, '2026-10'), { storyId: 'a', month: '2026-11', sittings: '{not json', totalSeconds: 50 }, { month: '2026-11' }, null, item('b', { s1aaaaaaa: 400 })], '2026-11', dur({ a: 3600, b: 3600 }));
    expect(used).toBe(2);                                                  // the damaged row is a usable row that counts nothing but its seconds
    expect(into.get('a')).toEqual({ qualified: 0, seconds: 50 });
    expect(into.get('b')).toEqual({ qualified: 1, seconds: 400 });
  });
});

describe('compareTotals', () => {
  it('is clean when everything matches', () => {
    const r = compareTotals('2026-11', maps({ a: T(2, 800), b: T(1, 400) }), maps({ a: T(2, 800), b: T(1, 400) }), 3);
    expect(r).toMatchObject({ ok: true, rowsScanned: 3, storiesChecked: 2, stored: T(3, 1200), recomputed: T(3, 1200) });
    expect(r.understated.count).toBe(0); expect(r.overstated.count).toBe(0);
  });
  it('flags listening that was not counted (stored lower) as a problem', () => {
    const r = compareTotals('2026-11', maps({ a: T(3, 1200) }), maps({ a: T(2, 800) }), 3);
    expect(r.ok).toBe(false);
    expect(r.understated.items[0]).toEqual({ storyId: 'a', storedQualified: 2, recomputedQualified: 3, storedSeconds: 800, recomputedSeconds: 1200 });
    expect(r.overstated.count).toBe(0);
  });
  it('flags a story missing from the stored totals', () => {
    const r = compareTotals('2026-11', maps({ a: T(1, 400) }), maps({}), 1);
    expect(r.ok).toBe(false);
    expect(r.understated.items[0].storyId).toBe('a');
  });
  it('flags only seconds being lower too', () => {
    expect(compareTotals('2026-11', maps({ a: T(1, 500) }), maps({ a: T(1, 400) }), 1).ok).toBe(false);
  });
  it('shows stored-higher as information only (deleted accounts keep their listening in the totals)', () => {
    const r = compareTotals('2026-11', maps({ a: T(1, 400) }), maps({ a: T(2, 800), gone: T(5, 3000) }), 1);
    expect(r.ok).toBe(true);
    expect(r.understated.count).toBe(0);
    expect(r.overstated.count).toBe(2);
    expect(r.stored).toEqual(T(7, 3800));
  });
  it('a story can be understated in one number and overstated in the other', () => {
    const r = compareTotals('2026-11', maps({ a: T(2, 300) }), maps({ a: T(1, 400) }), 1);
    expect(r.ok).toBe(false);
    expect(r.understated.count).toBe(1); expect(r.overstated.count).toBe(1);
  });
  it('keeps exact counts but lists only the first 50, sorted by story id', () => {
    const rec: Record<string, StoryTotals> = {};
    for (let i = 0; i < 120; i++) rec[`s${String(i).padStart(3, '0')}`] = T(1, 400);
    const r = compareTotals('2026-11', maps(rec), maps({}), 120);
    expect(r.understated.count).toBe(120);
    expect(r.understated.items).toHaveLength(AUDIT_LIST_LIMIT);
    expect(r.understated.items[0].storyId).toBe('s000');
  });
  it('an empty month is clean', () => {
    expect(compareTotals('2026-11', maps({}), maps({}), 0)).toMatchObject({ ok: true, storiesChecked: 0 });
  });
});
