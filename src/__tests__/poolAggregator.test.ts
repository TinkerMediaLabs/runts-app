import { foldListeners, combineDeltas, windowEndMs, foldStream, chunk, markerId, rowId, parseImage, MAX_ITEMS_PER_TRANSACTION, type StreamRecord, type RowImage } from '../../amplify/functions/pool-aggregator/core';

const img = (storyId: string, sittings: Record<string, number>, month = '2026-12'): RowImage =>
  ({ storyId, month, sittings, totalSeconds: Object.values(sittings).reduce((a, b) => a + b, 0) });
const ins = (id: string, n: RowImage): StreamRecord => ({ eventName: 'INSERT', eventID: id, newImage: n });
const mod = (id: string, o: RowImage, n: RowImage): StreamRecord => ({ eventName: 'MODIFY', eventID: id, oldImage: o, newImage: n });
const long = () => 3600;      // every story 1 hour: a sitting qualifies at 300 s

describe('foldStream', () => {
  it('a new row below the threshold adds seconds but no qualified listen', () => {
    expect(foldStream([ins('e1', img('s1', { a: 120 }))], long)).toEqual([{ storyId: 's1', month: '2026-12', qualified: 0, seconds: 120 }]);
  });
  it('a sitting crossing the threshold adds one qualified listen, once', () => {
    const r = foldStream([
      ins('e1', img('s1', { a: 120 })),
      mod('e2', img('s1', { a: 120 }), img('s1', { a: 310 })),
      mod('e3', img('s1', { a: 310 }), img('s1', { a: 400 })),
    ], long);
    expect(r).toEqual([{ storyId: 's1', month: '2026-12', qualified: 1, seconds: 400 }]);
  });
  it('different listeners add up', () => {
    const r = foldStream([ins('e1', img('s1', { a: 400 })), ins('e2', img('s1', { b: 500 }))], long);
    expect(r[0]).toMatchObject({ qualified: 2, seconds: 900 });
  });
  it('the cap of 3 per listener applies', () => {
    const o = img('s1', { a: 400, b: 400, c: 400 });
    const n = img('s1', { a: 400, b: 400, c: 400, d: 400 });
    expect(foldStream([ins('e1', o), mod('e2', o, n)], long)[0].qualified).toBe(3);       // the 4th sitting adds nothing
  });
  it('stories and months are kept apart', () => {
    const r = foldStream([ins('e1', img('s1', { a: 400 })), ins('e2', img('s2', { a: 400 })), ins('e3', img('s1', { a: 400 }, '2027-01'))], long);
    expect(r.map(x => `${x.storyId}/${x.month}`)).toEqual(['s1#2026-12'.replace('#', '/'), 's1/2027-01', 's2/2026-12']);
  });
  it('REMOVE (account deletion, expiry) changes nothing', () => {
    const r: StreamRecord = { eventName: 'REMOVE', eventID: 'e1', oldImage: img('s1', { a: 400 }) };
    expect(foldStream([r], long)).toEqual([]);
  });
  it('a record that changes nothing is dropped', () => {
    expect(foldStream([mod('e1', img('s1', { a: 400 }), img('s1', { a: 400 }))], long)).toEqual([]);
  });
  it('uses each story\'s own length for the threshold, and 5 minutes when it is unknown', () => {
    const dur = (id: string) => (id === 'short' ? 600 : id === 'unknown' ? null : 3600);     // short: qualifies at 120 s
    const r = foldStream([ins('e1', img('short', { a: 150 })), ins('e2', img('unknown', { a: 299 })), ins('e3', img('long', { a: 299 }))], dur);
    const q = Object.fromEntries(r.map(x => [x.storyId, x.qualified]));
    expect(q).toEqual({ short: 1, unknown: 0, long: 0 });
  });
  it('is the same however the batch is grouped (folding twice equals folding once)', () => {
    const recs = [ins('e1', img('s1', { a: 120 })), mod('e2', img('s1', { a: 120 }), img('s1', { a: 320 })), ins('e3', img('s2', { b: 700 }))];
    const whole = foldStream(recs, long);
    const parts = [...foldStream(recs.slice(0, 2), long), ...foldStream(recs.slice(2), long)];
    const sum = (ds: typeof whole) => ds.reduce((m, d) => ({ ...m, [rowId(d)]: [(m[rowId(d)]?.[0] ?? 0) + d.qualified, (m[rowId(d)]?.[1] ?? 0) + d.seconds] }), {} as Record<string, number[]>);
    expect(sum(parts)).toEqual(sum(whole));
  });
  it('output order is stable, so a retried batch splits the same way', () => {
    const a = foldStream([ins('e1', img('s2', { a: 400 })), ins('e2', img('s1', { a: 400 }))], long);
    const b = foldStream([ins('e2', img('s1', { a: 400 })), ins('e1', img('s2', { a: 400 }))], long);
    expect(a).toEqual(b);
  });
});

describe('chunk and markers', () => {
  it('splits at the transaction limit', () => {
    const items = Array.from({ length: MAX_ITEMS_PER_TRANSACTION * 2 + 5 }, (_, i) => i);
    const c = chunk(items);
    expect(c.map(x => x.length)).toEqual([MAX_ITEMS_PER_TRANSACTION, MAX_ITEMS_PER_TRANSACTION, 5]);
    expect(chunk([])).toEqual([]);
  });
  it('markers differ per chunk and are repeatable', () => {
    expect(markerId('evt-1', 0)).toBe('evt-1#0');
    expect(markerId('evt-1', 1)).not.toBe(markerId('evt-1', 0));
    expect(markerId('evt-1', 0)).toBe(markerId('evt-1', 0));
  });
});

describe('parseImage', () => {
  it('reads a row and its sittings text', () => {
    expect(parseImage({ storyId: 's1', month: '2026-12', sittings: '{"a":120,"b":400}', totalSeconds: 520 }))
      .toEqual({ storyId: 's1', month: '2026-12', sittings: { a: 120, b: 400 }, totalSeconds: 520 });
  });
  it('survives damaged or missing data', () => {
    expect(parseImage(null)).toBeNull();
    expect(parseImage({ month: '2026-12' })).toBeNull();
    expect(parseImage({ storyId: 's1', month: '2026-12', sittings: '{broken', totalSeconds: 'x' })).toEqual({ storyId: 's1', month: '2026-12', sittings: {}, totalSeconds: 0 });
    expect(parseImage({ storyId: 's1', month: '2026-12', sittings: '{"a":-5,"b":"x","c":60}' })!.sittings).toEqual({ c: 60 });
  });
});


describe('v2 listener counts (distinct, with the 28-day window)', () => {
  const DAY = 24 * 3600 * 1000;
  const T0 = Date.parse('2026-12-21T01:00:00Z');
  const endOf = () => T0 + 28 * DAY;
  const at = (rec: StreamRecord, ms: number): StreamRecord => ({ ...rec, at: ms });
  const long = () => 3600;
  it('a listener counts once however many sittings qualify', () => {
    const o = img('s1', { a: 400, b: 400 });
    const n = img('s1', { a: 400, b: 400, c: 400 });
    const r = foldListeners([at(ins('e1', o), T0 + DAY), at(mod('e2', o, n), T0 + 2 * DAY)], long, endOf);
    expect(r[0]).toMatchObject({ listeners: 1, listenersWin: 1 });
  });
  it('a listener who qualifies after the window counts, but not in the window', () => {
    const r = foldListeners([at(ins('e1', img('s1', { a: 400 })), T0 + 29 * DAY)], long, endOf);
    expect(r[0]).toMatchObject({ listeners: 1, listenersWin: 0 });
  });
  it('listening that does not qualify counts nothing', () => {
    expect(foldListeners([at(ins('e1', img('s1', { a: 100 })), T0)], long, endOf)).toEqual([]);
  });
  it('REMOVE changes nothing', () => {
    const r: StreamRecord = { eventName: 'REMOVE', eventID: 'e1', oldImage: img('s1', { a: 400 }), newImage: null, at: T0 };
    expect(foldListeners([r], long, endOf)).toEqual([]);
  });
  it('with no window known nothing is in the window', () => {
    expect(foldListeners([at(ins('e1', img('s1', { a: 400 })), T0)], long, () => null)[0]).toMatchObject({ listeners: 1, listenersWin: 0 });
  });
  it('windowEnd is 28 days after liveAt, else publishedAt', () => {
    expect(windowEndMs({ liveAt: '2026-12-21T01:00:00.000Z' })).toBe(T0 + 28 * DAY);
    expect(windowEndMs({ publishedAt: '2026-12-21T01:00:00.000Z' })).toBe(T0 + 28 * DAY);
    expect(windowEndMs({})).toBeNull();
  });
  it('combines with the v1 totals into one sorted list', () => {
    const recs = [at(ins('e1', img('s2', { a: 400 })), T0), at(ins('e2', img('s1', { a: 400 })), T0)];
    const c = combineDeltas(foldStream(recs, long), foldListeners(recs, long, endOf));
    expect(c.map(x => x.storyId)).toEqual(['s1', 's2']);
    expect(c[0]).toMatchObject({ qualified: 1, seconds: 400, listeners: 1, listenersWin: 1 });
  });
  it('a retried batch gives the same result', () => {
    const recs = [at(ins('e1', img('s1', { a: 400 })), T0)];
    expect(combineDeltas(foldStream(recs, long), foldListeners(recs, long, endOf))).toEqual(combineDeltas(foldStream(recs, long), foldListeners(recs, long, endOf)));
  });
});
