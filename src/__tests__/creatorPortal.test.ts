import { blockersFor, buildPortal, MAX_MONTHS, type StatementRow } from '../../amplify/functions/creator-portal/core';

const payee = { id: 'p1', name: 'Ann', agreementSignedAt: '2026-12-01', taxOnFile: true, payoutReady: true };
const st = (month: string, over: Partial<StatementRow> = {}): StatementRow => ({
  month, earnedCents: 1000, carriedInCents: 0, payableCents: 1000, carriedOutCents: 0, status: 'payable', heldReasons: [], storyIds: ['s1'], ...over,
});
const base = (over: any = {}) => ({
  payee, approvedMonths: new Set(['2026-10', '2026-11']), statements: [st('2026-10'), st('2026-11')],
  lines: [], titles: { s1: 'First', s2: 'Second' }, currentMonth: '2026-12', current: [], currentStoryIds: [], ...over,
});

describe('blockersFor', () => {
  it('lists what stops a payment', () => {
    expect(blockersFor({ id: 'p', name: 'x' })).toEqual(['agreement not signed', 'tax details missing', 'payout method not set up']);
    expect(blockersFor(payee)).toEqual([]);
  });
});

describe('buildPortal', () => {
  it('shows only approved months, newest first', () => {
    const out = buildPortal(base({ approvedMonths: new Set(['2026-10']), statements: [st('2026-10'), st('2026-11')] }));
    expect(out.months.map(m => m.month)).toEqual(['2026-10']);
    const both = buildPortal(base());
    expect(both.months.map(m => m.month)).toEqual(['2026-11', '2026-10']);
  });
  it('adds up lifetime earnings over every approved month, even beyond the months shown', () => {
    const many = Array.from({ length: MAX_MONTHS + 6 }, (_, i) => `2024-${String((i % 12) + 1).padStart(2, '0')}-${i}`);
    const out = buildPortal(base({ approvedMonths: new Set(many), statements: many.map(m => st(m)) }));
    expect(out.months).toHaveLength(MAX_MONTHS);
    expect(out.summary.lifetimeEarnedCents).toBe(1000 * (MAX_MONTHS + 6));
  });
  it('summary: payable now is every approved payable month not yet paid; held is what rolls forward', () => {
    expect(buildPortal(base()).summary).toMatchObject({ latestMonth: '2026-11', payableCents: 2000, heldCents: 0, paidCents: 0 });
    const held = buildPortal(base({ statements: [st('2026-10'), st('2026-11', { status: 'held', payableCents: 2500, carriedOutCents: 2500, heldReasons: ['tax details missing'] })] }));
    expect(held.summary).toMatchObject({ payableCents: 1000, heldCents: 2500 });
    expect(held.months[0].heldReasons).toEqual(['tax details missing']);
  });
  it('paid months leave payable now and show when and how they were paid', () => {
    const out = buildPortal(base({ payouts: [{ month: '2026-10', amountCents: 1000, method: 'wise', paidOn: '2026-11-20' }] }));
    expect(out.summary).toMatchObject({ payableCents: 1000, paidCents: 1000 });
    expect(out.months.find(m => m.month === '2026-10')!.paid).toEqual({ paidOn: '2026-11-20', method: 'wise' });
    expect(out.months.find(m => m.month === '2026-11')!.paid).toBeNull();
  });
  it('a voided payment counts as unpaid; a payment for a month that is not approved is ignored', () => {
    const voided = buildPortal(base({ payouts: [{ month: '2026-10', amountCents: 1000, method: 'wise', paidOn: '2026-11-20', voidedAt: 'x' }] }));
    expect(voided.summary).toMatchObject({ payableCents: 2000, paidCents: 0 });
    expect(voided.months.find(m => m.month === '2026-10')!.paid).toBeNull();
    expect(buildPortal(base({ payouts: [{ month: '2027-01', amountCents: 5, method: 'wise', paidOn: '2027-02-01' }] })).summary.paidCents).toBe(0);
  });
  it('shows nothing about who recorded a payment or its reference', () => {
    const text = JSON.stringify(buildPortal(base({ payouts: [{ month: '2026-10', amountCents: 1000, method: 'wise', paidOn: '2026-11-20', reference: 'SECRET', recordedBy: 'randy' } as any] })));
    expect(text).not.toMatch(/SECRET|randy|reference|recordedBy/);
  });
  it('lists each month\'s stories with titles, biggest share first', () => {
    const out = buildPortal(base({
      approvedMonths: new Set(['2026-11']), statements: [st('2026-11', { storyIds: ['s1', 's2'] })],
      lines: [{ month: '2026-11', storyId: 's1', qualified: 3, amountCents: 300, audioBy: 'AUTHOR' }, { month: '2026-11', storyId: 's2', qualified: 9, amountCents: 700, audioBy: 'RUNTS' }],
    }));
    expect(out.months[0].stories.map(s => [s.title, s.amountCents])).toEqual([['Second', 700], ['First', 300]]);
  });
  it('never mixes lines from another month', () => {
    const out = buildPortal(base({ lines: [{ month: '2026-10', storyId: 's1', qualified: 1, amountCents: 100 }] }));
    expect(out.months.find(m => m.month === '2026-11')!.stories).toEqual([]);
    expect(out.months.find(m => m.month === '2026-10')!.stories).toHaveLength(1);
  });
  it('this month so far: every story of the payee, listens and minutes, no money', () => {
    const out = buildPortal(base({ currentStoryIds: ['s1', 's2'], current: [{ storyId: 's2', qualified: 4, seconds: 725 }] }));
    expect(out.current.month).toBe('2026-12');
    expect(out.current.stories).toMatchObject([
      { storyId: 's2', title: 'Second', qualifiedSoFar: 4, minutesSoFar: 12 },
      { storyId: 's1', title: 'First', qualifiedSoFar: 0, minutesSoFar: 0, pointsSoFar: 0, liveAt: null, firstWindowEnds: null, inFirstWindow: false },
    ]);
    expect(JSON.stringify(out.current)).not.toMatch(/cents/i);
  });
  it('reports readiness to be paid', () => {
    expect(buildPortal(base()).payee).toEqual({ name: 'Ann', canBePaid: true, blockers: [] });
    expect(buildPortal(base({ payee: { id: 'p', name: 'Bob', taxOnFile: false, payoutReady: true, agreementSignedAt: 'x' } })).payee).toMatchObject({ canBePaid: false, blockers: ['tax details missing'] });
  });
  it('an unknown story title falls back, and an empty payee gives an empty portal', () => {
    expect(buildPortal(base({ titles: {}, currentStoryIds: ['zz'] })).current.stories[0].title).toBe('A story');
    const none = buildPortal(base({ approvedMonths: new Set(), statements: [] }));
    expect(none.months).toEqual([]);
    expect(none.summary).toEqual({ lifetimeEarnedCents: 0, latestMonth: null, payableCents: 0, heldCents: 0, paidCents: 0 });
  });
  it('contains nothing that identifies a listener or another payee', () => {
    const text = JSON.stringify(buildPortal(base({ lines: [{ month: '2026-11', storyId: 's1', qualified: 1, amountCents: 1 }] })));
    expect(text).not.toMatch(/userId|email|payeeId|owner/);
  });
});

describe('buildPortal, formula 2', () => {
  const v2line = { month: '2026-11', storyId: 's1', amountCents: 5000, band: 'Medium', listeners: 12, ratingsN: 4, ratingsSum: 30, commenters: 2, sharers: 1, pointsMicro: 14_800_000, newStoryCents: 1000, bonusCents: 1500, bonusPlace: 2, listeningCents: 2500 };
  it('shows how a story earned: band, points, counts and each layer', () => {
    const out = buildPortal(base({ approvedMonths: new Set(['2026-11']), statements: [st('2026-11')], lines: [v2line] }));
    expect(out.months[0].stories[0].detail).toEqual({
      band: 'Medium', points: 14.8, listeners: 12, ratingsN: 4, ratingAvg: 7.5, commenters: 2, sharers: 1,
      newStoryCents: 1000, bonusCents: 1500, bonusPlace: 2, listeningCents: 2500,
    });
  });
  it('lines of earlier (formula 1) months have no detail', () => {
    const out = buildPortal(base({ approvedMonths: new Set(['2026-11']), statements: [st('2026-11')], lines: [{ month: '2026-11', storyId: 's1', qualified: 3, amountCents: 300 }] }));
    expect(out.months[0].stories[0].detail).toBeNull();
  });
  it('shows no listener detail anywhere: only counts for the creator\'s own stories', () => {
    const text = JSON.stringify(buildPortal(base({ approvedMonths: new Set(['2026-11']), statements: [st('2026-11')], lines: [v2line] })));
    expect(text).not.toMatch(/userId|commentIds|email/i);
  });
  it('this month so far: points (with the first-28-days bonus), counts, go-live and the end of the first 28 days', () => {
    const out = buildPortal(base({
      currentStoryIds: ['s1', 's2'], titles: { s1: 'First', s2: 'Second' },
      goLive: { s1: '2026-12-10T01:00:00.000Z', s2: '2026-01-01T00:00:00.000Z' }, nowMs: Date.parse('2026-12-21T12:00:00Z'),
      current: [
        { storyId: 's1', qualified: 5, seconds: 1800, listeners: 5, listenersWin: 5, ratingsN: 2, ratingsSum: 16, ratingsSumWin: 16, commenters: 1, commentersWin: 1, sharers: 0, sharersWin: 0 },
        { storyId: 's2', qualified: 2, seconds: 600, listeners: 2, listenersWin: 0, ratingsN: 0, ratingsSum: 0, ratingsSumWin: 0, commenters: 0, commentersWin: 0, sharers: 1, sharersWin: 0 },
      ],
    }));
    const first = out.current.stories.find(s => s.storyId === 's1')!;
    expect(first.pointsSoFar).toBe(11.4);                       // (5 + 1.6 + 1) x 1.5
    expect(first).toMatchObject({ listeners: 5, ratingsN: 2, ratingAvg: 8, commenters: 1, inFirstWindow: true });
    expect(first.firstWindowEnds).toBe('2027-01-07');
    const old = out.current.stories.find(s => s.storyId === 's2')!;
    expect(old.pointsSoFar).toBe(3);
    expect(old.inFirstWindow).toBe(false);
  });
});
