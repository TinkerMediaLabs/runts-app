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
    expect(out.current.stories).toEqual([
      { storyId: 's2', title: 'Second', qualifiedSoFar: 4, minutesSoFar: 12 },
      { storyId: 's1', title: 'First', qualifiedSoFar: 0, minutesSoFar: 0 },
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
