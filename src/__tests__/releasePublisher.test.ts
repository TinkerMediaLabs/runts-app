import { nextSlots, centralToUtc, readinessProblems, livePatch, windowStart, isDue } from '../../amplify/functions/release-publisher/core';

describe('release slots', () => {
  it('Sunday 7 pm Central in winter is 01:00 UTC Monday (UTC-6)', () => {
    expect(centralToUtc(2026, 12, 20, 19).toISOString()).toBe('2026-12-21T01:00:00.000Z');
  });
  it('Thursday 7 pm Central in summer is 00:00 UTC Friday (UTC-5)', () => {
    expect(centralToUtc(2026, 7, 2, 19).toISOString()).toBe('2026-07-03T00:00:00.000Z');
  });
  it('lists the next slots in order, Sunday and Thursday', () => {
    // Sun Dec 20 2026 12:00 local (18:00 UTC)
    const s = nextSlots(new Date('2026-12-20T18:00:00Z'), 4);
    expect(s).toEqual(['2026-12-21T01:00:00.000Z', '2026-12-25T01:00:00.000Z', '2026-12-28T01:00:00.000Z', '2027-01-01T01:00:00.000Z']);
  });
  it('skips a slot that has already passed', () => {
    const s = nextSlots(new Date('2026-12-21T01:00:00Z'), 1);
    expect(s[0]).toBe('2026-12-25T01:00:00.000Z');
  });
  it('spans the spring clock change', () => {
    const s = nextSlots(new Date('2027-03-11T12:00:00Z'), 3);
    // Thu Mar 11 7pm CST = 01:00Z Mar 12; Sun Mar 14 7pm CDT = 00:00Z Mar 15; Thu Mar 18 7pm CDT = 00:00Z Mar 19
    expect(s).toEqual(['2027-03-12T01:00:00.000Z', '2027-03-15T00:00:00.000Z', '2027-03-19T00:00:00.000Z']);
  });
});

describe('release rules', () => {
  const ok = { id: 's1', title: 'T', audioUri: 'a', imageUri: 'i', authorId: 'au', primaryTagId: 't', duration: 600 };
  it('a complete story is ready', () => expect(readinessProblems(ok)).toEqual([]));
  it('lists what is missing', () => expect(readinessProblems({ ...ok, audioUri: '', imageUri: undefined })).toEqual(['no audio', 'no cover']));
  it('a missing story is a problem', () => expect(readinessProblems(undefined)).toEqual(['story not found']));
  it('live patch sets the go-live time and the year', () => {
    expect(livePatch(ok, '2026-12-21T01:00:00.000Z')).toEqual({ live: 'true', liveAt: '2026-12-21T01:00:00.000Z', publishedAt: '2026-12-21T01:00:00.000Z', publishedYear: 2026 });
  });
  it('keeps a hand-set publishedYear (classics)', () => {
    expect(livePatch({ ...ok, publishedYear: 1908 }, '2026-12-21T01:00:00.000Z').publishedYear).toBe(1908);
  });
  it('window starts at liveAt, else publishedAt', () => {
    expect(windowStart({ liveAt: 'a', publishedAt: 'b' })).toBe('a');
    expect(windowStart({ publishedAt: 'b' })).toBe('b');
  });
  it('isDue', () => {
    expect(isDue('2026-12-21T01:00:00.000Z', new Date('2026-12-21T01:00:00Z'))).toBe(true);
    expect(isDue('2026-12-21T01:00:01.000Z', new Date('2026-12-21T01:00:00Z'))).toBe(false);
    expect(isDue('nonsense', new Date())).toBe(false);
  });
});
