import { applyTick, FLUSH_EVERY_SECONDS, MAX_TICK_CREDIT_SECONDS, SITTING_GAP_MS, type CarState } from '../../amplify/functions/car-progress/ticks';
import { signPass } from '../../amplify/functions/car-progress/pass';
import { handleProgress, type ProgressDeps } from '../../amplify/functions/car-progress/core';

let n = 0;
const newId = () => `sitting${++n}xx`;
const T0 = Date.UTC(2026, 11, 13, 12, 0, 0);
const at = (sec: number) => T0 + sec * 1000;

// Plays the ticks through applyTick the way the handler does (store the state, collect the reports).
function play(ticks: Array<{ t: number; pos: number; force?: boolean }>, start: CarState | null = null) {
  let state = start;
  const reports: Array<{ sittingId: string; seconds: number }> = [];
  for (const k of ticks) {
    const r = applyTick(state, { ts: at(k.t), position: k.pos }, newId, k.force);
    if (r.save) state = r.state;
    if (r.report) reports.push(r.report);
  }
  return { state, reports };
}
const steady = (from: number, to: number, startPos = 100) => { const out = []; for (let t = from; t <= to; t += 15) out.push({ t, pos: startPos + (t - from) }); return out; };

beforeEach(() => { n = 0; });

describe('applyTick', () => {
  it('the first tick starts a sitting and credits nothing', () => {
    const r = applyTick(null, { ts: at(0), position: 100 }, newId);
    expect(r.save).toBe(true);
    expect(r.state).toMatchObject({ seconds: 0, reported: 0, lastTs: at(0), lastPos: 100 });
    expect(r.report).toBeNull();
  });
  it('steady listening credits the time that passed', () => {
    const { state } = play(steady(0, 90));          // 7 ticks, 90 s of playing
    expect(state?.seconds).toBe(90);
  });
  it('sends to the listening record about once a minute, with the sitting total', () => {
    const { reports } = play(steady(0, 135));
    expect(reports.map(r => r.seconds)).toEqual([60, 120]);
    expect(new Set(reports.map(r => r.sittingId)).size).toBe(1);
    expect(FLUSH_EVERY_SECONDS).toBe(60);
  });
  it('a pause in between credits only the playing, not the pause', () => {
    // playing 0..30, paused for 20 minutes, playing again (positions continue)
    const { state } = play([...steady(0, 30), { t: 30 + 1200 + 15, pos: 145 }]);
    expect(state?.seconds).toBe(30 + 15);
    expect(state?.sittingId).toBe('sitting1xx');     // 20 minutes is under the 30 minute gap: same sitting
  });
  it('skipping ahead credits at most the time that passed', () => {
    const { state } = play([{ t: 0, pos: 100 }, { t: 15, pos: 115 }, { t: 30, pos: 2000 }]);   // jumped forward by half an hour
    expect(state?.seconds).toBe(15 + 15);
  });
  it('skipping back credits nothing for that tick, and counting continues from the new place', () => {
    const { state } = play([{ t: 0, pos: 1000 }, { t: 15, pos: 1015 }, { t: 30, pos: 200 }, { t: 45, pos: 215 }]);
    expect(state?.seconds).toBe(15 + 0 + 15);
  });
  it('faster playback counts wall-clock time like the phone', () => {
    const { state } = play([{ t: 0, pos: 0 }, { t: 15, pos: 22.5 }, { t: 30, pos: 45 }]);       // 1.5x
    expect(state?.seconds).toBe(30);
  });
  it('a lost tick is covered by the next one', () => {
    const { state } = play([{ t: 0, pos: 100 }, { t: 15, pos: 115 }, { t: 45, pos: 145 }]);     // the tick at 30 never arrived
    expect(state?.seconds).toBe(45);
  });
  it('the same tick twice, or an old one, changes nothing', () => {
    const a = applyTick(null, { ts: at(0), position: 100 }, newId);
    const b = applyTick(a.state, { ts: at(15), position: 115 }, newId);
    expect(applyTick(b.state, { ts: at(15), position: 115 }, newId)).toMatchObject({ save: false, report: null });
    expect(applyTick(b.state, { ts: at(5), position: 105 }, newId)).toMatchObject({ save: false, report: null });
  });
  it('a gap of more than 30 minutes starts a new sitting and sends the old one first', () => {
    const first = play(steady(0, 45));              // 45 s, not sent yet (under a minute)
    const after = applyTick(first.state, { ts: at(45) + SITTING_GAP_MS + 1000, position: 500 }, newId);
    expect(after.report).toEqual({ sittingId: 'sitting1xx', seconds: 45 });
    expect(after.state).toMatchObject({ sittingId: 'sitting2xx', seconds: 0, reported: 0 });
  });
  it('the last, shorter tick of a pause sends what is left', () => {
    const { reports } = play([...steady(0, 30), { t: 38, pos: 138 }]);        // 8 s after the last tick: playback paused
    expect(reports).toEqual([{ sittingId: 'sitting1xx', seconds: 38 }]);
  });
  it('the end of the story sends what is left (force)', () => {
    const { reports } = play([...steady(0, 30), { t: 45, pos: 145, force: true }]);
    expect(reports).toEqual([{ sittingId: 'sitting1xx', seconds: 45 }]);
  });
  it('never sends the same total twice', () => {
    const { reports } = play([...steady(0, 30), { t: 38, pos: 138 }, { t: 39, pos: 139 }]);
    expect(reports.map(r => r.seconds)).toEqual([38, 39]);                    // growing totals only
  });
  it('limits what one tick can credit', () => {
    const { state } = play([{ t: 0, pos: 0 }, { t: 1500, pos: 10000 }]);      // 25 min later, huge jump: capped by time anyway
    expect(state?.seconds).toBe(1500);
    expect(MAX_TICK_CREDIT_SECONDS).toBe(1800);
  });
  it('refuses nonsense and keeps the old state', () => {
    const a = applyTick(null, { ts: at(0), position: 100 }, newId);
    for (const bad of [{ ts: NaN, position: 1 }, { ts: 0, position: 1 }, { ts: at(20), position: -5 }, { ts: at(20), position: Infinity }]) {
      expect(applyTick(a.state, bad, newId)).toMatchObject({ save: false, report: null });
    }
  });
});

describe('car progress receiver and the listening record', () => {
  const SECRET = 's';
  const NOW = Date.UTC(2026, 11, 13);
  const auth = `Bearer ${signPass({ userId: 'u1', owner: 'u1::bob' }, SECRET, NOW).pass}`;
  const listen = jest.fn();
  const deps = (over: Partial<ProgressDeps> = {}): ProgressDeps => ({
    secret: SECRET, now: () => NOW, saveProgress: jest.fn(), finish: jest.fn(), listen, ...over,
  });
  const post = (body: any, d = deps()) => handleProgress({ authorization: auth, body: JSON.stringify(body) }, d);
  beforeEach(() => listen.mockReset());

  it('passes each tick of a car story to the listening record, before saving progress', async () => {
    const d = deps();
    await post({ mediaId: 'continue:abc', position: 120, duration: 3600, timestamp: 1765627200000 }, d);
    expect(listen).toHaveBeenCalledWith({ userId: 'u1', storyId: 'abc', ts: 1765627200000, position: 120, final: false });
    expect(d.saveProgress).toHaveBeenCalledWith({ userId: 'u1', owner: 'u1::bob', storyId: 'abc', position: 120 });
  });
  it('marks the last seconds of a story as final, and still finishes it', async () => {
    const d = deps();
    await post({ mediaId: 'playlist:abc', position: 3590, duration: 3600, timestamp: 1765627200000 }, d);
    expect(listen).toHaveBeenCalledWith(expect.objectContaining({ final: true }));
    expect(d.finish).toHaveBeenCalled();
  });
  it('ignores stories started on the phone (their listening is counted by the app)', async () => {
    await post({ mediaId: 'story-123-from-phone', position: 120, duration: 3600, timestamp: 1765627200000 });
    expect(listen).not.toHaveBeenCalled();
  });
  it('ignores ticks with no usable timestamp or position, and never without a valid pass', async () => {
    await post({ mediaId: 'continue:abc', position: 120, duration: 3600 });
    await post({ mediaId: 'continue:abc', position: 0, duration: 3600, timestamp: 1765627200000 });
    expect(listen).not.toHaveBeenCalled();
    const out = await handleProgress({ authorization: 'Bearer nope', body: JSON.stringify({ mediaId: 'continue:abc', position: 120, duration: 3600, timestamp: 1765627200000 }) }, deps());
    expect(out.status).toBe(401);
    expect(listen).not.toHaveBeenCalled();
  });
  it('a failing listening record never stops progress from being saved', async () => {
    listen.mockRejectedValue(new Error('db down'));
    const d = deps();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const out = await post({ mediaId: 'continue:abc', position: 120, duration: 3600, timestamp: 1765627200000 }, d);
    expect(out.status).toBe(204);
    expect(d.saveProgress).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('works unchanged when no listening hook is given', async () => {
    const d = deps({ listen: undefined });
    expect((await post({ mediaId: 'continue:abc', position: 120, duration: 3600, timestamp: 1765627200000 }, d)).status).toBe(204);
    expect(d.saveProgress).toHaveBeenCalled();
  });
});
