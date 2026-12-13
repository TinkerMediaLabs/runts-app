import { ListenTracker, SITTING_GAP_MS, REPORT_EVERY_SECONDS, newSittingId } from '../lib/listenSittings';

const mk = () => { let n = 0; return new ListenTracker(() => `sitting-${String(++n).padStart(4, '0')}`); };
const T0 = 1_000_000_000_000;

describe('ListenTracker', () => {
  it('reports nothing until 2 minutes have played', () => {
    const t = mk();
    for (let i = 0; i < 11; i++) t.tick('s1', T0 + i * 10_000, 10_000);          // 110 s
    expect(t.collect(false, T0 + 110_000)).toEqual([]);
    t.tick('s1', T0 + 120_000, 10_000);                                           // 120 s
    expect(t.collect(false, T0 + 120_000)).toEqual([{ storyId: 's1', sittingId: 'sitting-0001', seconds: 120 }]);
  });
  it('sends totals, not increments, and only when 2 more minutes have played', () => {
    const t = mk();
    for (let i = 0; i < 12; i++) t.tick('s1', T0 + i * 10_000, 10_000);
    t.collect(false, T0 + 120_000);
    for (let i = 12; i < 23; i++) t.tick('s1', T0 + i * 10_000, 10_000);          // 110 s since the last report
    expect(t.collect(false, T0 + 230_000)).toEqual([]);
    t.tick('s1', T0 + 230_000, 10_000);
    expect(t.collect(false, T0 + 240_000)).toEqual([{ storyId: 's1', sittingId: 'sitting-0001', seconds: 240 }]);
  });
  it('force sends anything new, and nothing twice', () => {
    const t = mk();
    t.tick('s1', T0, 10_000); t.tick('s1', T0 + 10_000, 10_000);
    expect(t.collect(true, T0 + 20_000)).toEqual([{ storyId: 's1', sittingId: 'sitting-0001', seconds: 20 }]);
    expect(t.collect(true, T0 + 20_000)).toEqual([]);
  });
  it('a pause shorter than 30 minutes keeps the same sitting', () => {
    const t = mk();
    t.tick('s1', T0, 240_000);
    t.tick('s1', T0 + SITTING_GAP_MS, 60_000);                                       // exactly 30 minutes after the last play: still the same
    expect(t.collect(true, T0 + 999_999_999)[0]).toMatchObject({ sittingId: 'sitting-0001', seconds: 300 });
  });
  it('a pause longer than 30 minutes starts a new sitting', () => {
    const t = mk();
    t.tick('s1', T0, 240_000);
    t.collect(true, T0 + 240_000);
    t.tick('s1', T0 + SITTING_GAP_MS + 1, 240_000);                                   // one millisecond over 30 minutes
    expect(t.collect(true, T0 + 9e9)).toEqual([{ storyId: 's1', sittingId: 'sitting-0002', seconds: 240 }]);
  });
  it('keeps stories apart', () => {
    const t = mk();
    t.tick('s1', T0, 60_000); t.tick('s2', T0 + 1, 30_000);
    const r = t.collect(true, T0 + 10);
    expect(r.map(x => [x.storyId, x.seconds]).sort()).toEqual([['s1', 60], ['s2', 30]]);
    expect(new Set(r.map(x => x.sittingId)).size).toBe(2);
  });
  it('ignores empty or invalid ticks', () => {
    const t = mk();
    t.tick('', T0, 10_000); t.tick('s1', T0, 0); t.tick('s1', T0, -5); t.tick('s1', T0, NaN);
    expect(t.collect(true, T0)).toEqual([]);
  });
  it('forgets a finished, fully sent sitting after the gap', () => {
    const t = mk();
    t.tick('s1', T0, 60_000); t.collect(true, T0 + 1);
    t.collect(false, T0 + 60_000 + SITTING_GAP_MS + 5);
    expect(t.snapshot()).toEqual({});
  });
  it('keeps an unsent sitting past the gap until it is sent', () => {
    const t = mk();
    t.tick('s1', T0, 60_000);
    t.collect(false, T0 + SITTING_GAP_MS * 3);
    expect(Object.keys(t.snapshot())).toEqual(['s1']);
  });
  it('survives a snapshot and restore, and ignores a damaged one', () => {
    const t = mk();
    t.tick('s1', T0, 100_000);
    const snap = JSON.parse(JSON.stringify(t.snapshot()));
    const u = mk(); u.restore(snap);
    u.tick('s1', T0 + 100_000, 30_000);
    expect(u.collect(true, T0 + 130_000)).toEqual([{ storyId: 's1', sittingId: 'sitting-0001', seconds: 130 }]);
    const bad = mk(); bad.restore({ s1: { sittingId: 5, seconds: 'x' } }); bad.restore('nope'); bad.restore(null);
    expect(bad.snapshot()).toEqual({});
  });
  it('REPORT_EVERY_SECONDS is 2 minutes', () => expect(REPORT_EVERY_SECONDS).toBe(120));
});

describe('newSittingId', () => {
  it('is 8 to 40 letters and digits and differs each time', () => {
    const a = newSittingId(), b = newSittingId();
    expect(a).toMatch(/^[A-Za-z0-9]{8,40}$/);
    expect(a).not.toBe(b);
  });
});
