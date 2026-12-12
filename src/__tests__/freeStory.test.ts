import {
  DAY_MS, DEFAULT_INTERVAL_DAYS, MAX_RELEASES, RELEASE_WINDOW_MS,
  parseIntervalDays, decideAccess, startRecord, finishRecord, releaseRecord, statusOf, activeStoryId,
} from '../../amplify/functions/free-story/core';

const T0 = 1_800_000_000_000;
const A = 'stories/audio/a.mp3';
const B = 'stories/audio/b.mp3';

describe('parseIntervalDays', () => {
  it('defaults when missing or silly', () => {
    for (const v of [undefined, null, '', 'abc', 0, -3, NaN]) expect(parseIntervalDays(v)).toBe(DEFAULT_INTERVAL_DAYS);
  });
  it('reads numbers and strings, kept within 1 to 30', () => {
    expect(parseIntervalDays('7')).toBe(7);
    expect(parseIntervalDays(3)).toBe(3);
    expect(parseIntervalDays(0.2)).toBe(1);
    expect(parseIntervalDays(400)).toBe(30);
  });
});

describe('decideAccess', () => {
  it('a new person may start any story', () => {
    expect(decideAccess(null, A, T0, 5)).toEqual({ kind: 'start' });
  });
  it('their started story stays playable, even after the wait is over', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(decideAccess(r, A, T0 + 1000, 5)).toEqual({ kind: 'active' });
    expect(decideAccess(r, A, T0 + 9 * DAY_MS, 5)).toEqual({ kind: 'active' });
  });
  it('other stories are locked during the wait, with the unlock time', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(decideAccess(r, B, T0 + DAY_MS, 5)).toEqual({ kind: 'locked', nextFreeAt: T0 + 5 * DAY_MS });
  });
  it('the slot opens exactly at start + interval', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(decideAccess(r, B, T0 + 5 * DAY_MS - 1, 5).kind).toBe('locked');
    expect(decideAccess(r, B, T0 + 5 * DAY_MS, 5)).toEqual({ kind: 'start' });
  });
  it('a finished story is locked again, and the wait still counts from when it started', () => {
    const r = finishRecord(startRecord(null, 's1', A, T0), 's1', T0 + 3600_000);
    expect(decideAccess(r, A, T0 + 3600_000 * 2, 5)).toEqual({ kind: 'locked', nextFreeAt: T0 + 5 * DAY_MS });
    expect(activeStoryId(r)).toBeNull();
  });
  it('a changed interval applies at once', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(decideAccess(r, B, T0 + 4 * DAY_MS, 5).kind).toBe('locked');
    expect(decideAccess(r, B, T0 + 4 * DAY_MS, 3).kind).toBe('start');
  });
});

describe('finishRecord', () => {
  it('ignores a story that is not their free story', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(finishRecord(r, 's2', T0 + 1)).toBe(r);
  });
  it('does not change a story already finished', () => {
    const r = finishRecord(startRecord(null, 's1', A, T0), 's1', T0 + 10)!;
    expect(finishRecord(r, 's1', T0 + 99)!.finishedAt).toBe(T0 + 10);
  });
});

describe('releaseRecord', () => {
  it('gives the slot back just after a start', () => {
    const r = startRecord(null, 's1', A, T0);
    const out = releaseRecord(r, 's1', T0 + 30_000);
    expect(out.ok).toBe(true);
    expect(decideAccess(out.record, B, T0 + 31_000, 5)).toEqual({ kind: 'start' });
  });
  it('refuses once the first minutes have passed', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(releaseRecord(r, 's1', T0 + RELEASE_WINDOW_MS + 1).ok).toBe(false);
  });
  it('refuses another story and a finished one', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(releaseRecord(r, 's2', T0 + 1000).ok).toBe(false);
    expect(releaseRecord(finishRecord(r, 's1', T0 + 500), 's1', T0 + 1000).ok).toBe(false);
  });
  it('is capped per day so a modified app cannot collect free stories', () => {
    let r: any = null; let t = T0;
    for (let i = 0; i < MAX_RELEASES; i++) {
      r = startRecord(r, 's' + i, A, t);
      const out = releaseRecord(r, 's' + i, t + 1000);
      expect(out.ok).toBe(true);
      r = out.record; t += 2000;
    }
    r = startRecord(r, 'sx', A, t);
    expect(releaseRecord(r, 'sx', t + 1000).ok).toBe(false);
    // a day later the count has reset
    const later = t + DAY_MS + 5000;
    r = startRecord(r, 'sy', A, later);
    expect(releaseRecord(r, 'sy', later + 1000).ok).toBe(true);
  });
});

describe('statusOf', () => {
  it('open for a new person', () => {
    expect(statusOf(null, T0, 5)).toEqual({ slotOpen: true, activeStoryId: null, nextFreeAt: 0, intervalDays: 5 });
  });
  it('waiting, with the story they can still finish', () => {
    const r = startRecord(null, 's1', A, T0);
    expect(statusOf(r, T0 + DAY_MS, 5)).toEqual({ slotOpen: false, activeStoryId: 's1', nextFreeAt: T0 + 5 * DAY_MS, intervalDays: 5 });
  });
});
