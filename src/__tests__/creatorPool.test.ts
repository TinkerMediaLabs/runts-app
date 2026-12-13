import { computePool, validate, isClosedMonth, nextMonth, runOrderError, MIN_PAYOUT_CENTS, type RunInput } from '../../amplify/functions/creator-pool/core';

const good = { agreementSigned: true, taxOnFile: true, payoutReady: true };
const base = (over: Partial<RunInput> = {}): RunInput => ({
  netRevenueCents: 192300,
  stories: [
    { storyId: 'a1', payeeId: 'ann', audioBy: 'AUTHOR', qualified: 100 },
    { storyId: 'a2', payeeId: 'ann', audioBy: 'RUNTS', qualified: 100 },
    { storyId: 'b1', payeeId: 'bob', audioBy: 'RUNTS', qualified: 300 },
    { storyId: 'r1', qualified: 500 },
  ],
  payees: [{ payeeId: 'ann', ...good }, { payeeId: 'bob', ...good }],
  ...over,
});
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('computePool', () => {
  it('takes 30% of net revenue, rounded down to a whole cent', () => {
    expect(computePool(base()).poolCents).toBe(57690);
    expect(computePool(base({ netRevenueCents: 100 })).poolCents).toBe(30);
    expect(computePool(base({ netRevenueCents: 101 })).poolCents).toBe(30);        // 30.3 rounds down
    expect(computePool(base({ poolBp: 4000 })).poolCents).toBe(76920);
  });
  it('lines add up to the pool to the cent, and payees plus Runts add up to the lines', () => {
    const r = computePool(base());
    expect(sum(r.lines.map(l => l.amountCents))).toBe(r.poolCents);
    expect(sum(r.statements.map(s => s.earnedCents)) + r.runtsKeepsCents).toBe(r.poolCents);
    expect(r.unallocatedCents).toBe(0);
  });
  it('author-supplied audio counts 1.25 times', () => {
    const r = computePool(base());
    const a1 = r.lines.find(l => l.storyId === 'a1')!, a2 = r.lines.find(l => l.storyId === 'a2')!;
    expect(a1.weightUnits).toBe(125 * 10000); expect(a2.weightUnits).toBe(100 * 10000);
    expect(a1.amountCents).toBeGreaterThan(a2.amountCents);
    expect(a1.amountCents / a2.amountCents).toBeCloseTo(1.25, 2);
  });
  it('Runts-owned stories count in the total and Runts keeps their share', () => {
    const r = computePool(base());
    expect(r.lines.find(l => l.storyId === 'r1')!.payeeId).toBeNull();
    expect(r.runtsKeepsCents).toBe(r.lines.find(l => l.storyId === 'r1')!.amountCents);
    expect(r.runtsKeepsCents).toBeGreaterThan(0);
  });
  it('divides exactly even when the cents do not divide evenly (three equal stories, $1.00 pool)', () => {
    const r = computePool({ netRevenueCents: 333, poolBp: 3000, stories: ['x', 'y', 'z'].map(id => ({ storyId: id, payeeId: 'p', qualified: 1 })), payees: [{ payeeId: 'p', ...good }] });
    expect(r.poolCents).toBe(99);
    expect(r.lines.map(l => l.amountCents)).toEqual([33, 33, 33]);
    const r2 = computePool({ netRevenueCents: 334, poolBp: 3000, stories: ['x', 'y', 'z'].map(id => ({ storyId: id, payeeId: 'p', qualified: 1 })), payees: [{ payeeId: 'p', ...good }] });
    expect(r2.poolCents).toBe(100);
    expect(r2.lines.map(l => l.amountCents)).toEqual([34, 33, 33]);                 // the spare cent goes to the first by id on a tie
  });
  it('is exact for very large numbers', () => {
    const r = computePool({ netRevenueCents: 9_000_000_000_000, stories: [
      { storyId: 'a', payeeId: 'p', qualified: 123_456_789 }, { storyId: 'b', payeeId: 'p', qualified: 987_654_321 }, { storyId: 'c', qualified: 55_555_555 }], payees: [{ payeeId: 'p', ...good }] });
    expect(sum(r.lines.map(l => l.amountCents))).toBe(r.poolCents);
    expect(r.poolCents).toBe(2_700_000_000_000);
  });
  it('is the same on every run and in any input order', () => {
    const a = computePool(base());
    const b = computePool(base({ stories: [...base().stories].reverse(), payees: [...base().payees].reverse() }));
    expect(b).toEqual(a);
  });
  it('nobody listened: the whole pool is unallocated, nothing is paid', () => {
    const r = computePool(base({ stories: base().stories.map(s => ({ ...s, qualified: 0 })) }));
    expect(r.unallocatedCents).toBe(57690);
    expect(r.lines.every(l => l.amountCents === 0)).toBe(true);
    expect(r.statements.every(s => s.earnedCents === 0)).toBe(true);
  });
  it('no stories at all is fine', () => {
    const r = computePool({ netRevenueCents: 1000, stories: [], payees: [] });
    expect(r.unallocatedCents).toBe(300); expect(r.lines).toEqual([]);
  });
  it('zero revenue pays nothing', () => {
    const r = computePool(base({ netRevenueCents: 0 }));
    expect(r.poolCents).toBe(0); expect(sum(r.lines.map(l => l.amountCents))).toBe(0);
  });
  it('a story pointing at an unknown payee is not paid, and AUTHOR audio without a payee gets no bonus', () => {
    const r = computePool(base({ stories: [{ storyId: 'g', payeeId: 'nobody', audioBy: 'AUTHOR', qualified: 10 }, { storyId: 'h', qualified: 10, audioBy: 'AUTHOR' }] }));
    expect(r.lines.every(l => l.payeeId === null && l.audioBy === 'RUNTS')).toBe(true);
    expect(r.statements).toEqual([]);
  });
});

describe('statements', () => {
  it('pays when over the minimum and everything is in place', () => {
    const s = computePool(base()).statements.find(x => x.payeeId === 'ann')!;
    expect(s.status).toBe('payable'); expect(s.carriedOutCents).toBe(0); expect(s.storyIds).toEqual(['a1', 'a2']);
  });
  it('carries a balance under $25 to next month', () => {
    const r = computePool({ netRevenueCents: 5000, stories: [{ storyId: 's', payeeId: 'p', qualified: 1 }], payees: [{ payeeId: 'p', ...good }] });
    const s = r.statements[0];
    expect(s.earnedCents).toBe(1500); expect(s.status).toBe('carried'); expect(s.carriedOutCents).toBe(1500);
  });
  it('adds earlier carried balances, and pays once the total reaches the minimum', () => {
    const r = computePool({ netRevenueCents: 5000, stories: [{ storyId: 's', payeeId: 'p', qualified: 1 }], payees: [{ payeeId: 'p', ...good }], carriedInCents: { p: 1000 } });
    const s = r.statements[0];
    expect(s.payableCents).toBe(2500); expect(s.status).toBe('payable'); expect(s.carriedOutCents).toBe(0);
    expect(MIN_PAYOUT_CENTS).toBe(2500);                                          // exactly $25 pays
  });
  it('a payee with only a carried balance still gets a statement', () => {
    const r = computePool({ netRevenueCents: 0, stories: [], payees: [{ payeeId: 'p', ...good }], carriedInCents: { p: 2000 } });
    expect(r.statements).toHaveLength(1); expect(r.statements[0]).toMatchObject({ payableCents: 2000, status: 'carried', carriedOutCents: 2000 });
  });
  it('holds the money (earned, never lost) until the agreement, tax details and payout method are in place', () => {
    const r = computePool(base({ payees: [{ payeeId: 'ann', agreementSigned: false, taxOnFile: false, payoutReady: false }, { payeeId: 'bob', ...good }] }));
    const ann = r.statements.find(s => s.payeeId === 'ann')!;
    expect(ann.status).toBe('held');
    expect(ann.heldReasons).toEqual(['agreement not signed', 'tax details missing', 'payout method not set up']);
    expect(ann.carriedOutCents).toBe(ann.payableCents);
    expect(ann.earnedCents).toBeGreaterThan(0);
  });
});

describe('validate', () => {
  it('refuses bad input', () => {
    expect(validate(base({ netRevenueCents: -1 }))).toMatch(/whole number of cents/);
    expect(validate(base({ netRevenueCents: 10.5 }))).toMatch(/whole number of cents/);
    expect(validate(base({ poolBp: 10001 }))).toMatch(/Pool share/);
    expect(validate(base({ stories: [{ storyId: 'a', qualified: 1 }, { storyId: 'a', qualified: 2 }] }))).toMatch(/twice/);
    expect(validate(base({ stories: [{ storyId: 'a', qualified: -1 }] }))).toMatch(/invalid listen count/);
    expect(validate(base({ payees: [{ payeeId: 'x' }, { payeeId: 'x' }] }))).toMatch(/Payee x appears twice/);
    expect(validate(base({ carriedInCents: { ann: -5 } }))).toMatch(/Carried balance/);
    expect(() => computePool(base({ netRevenueCents: NaN }))).toThrow();
  });
  it('accepts good input', () => { expect(validate(base())).toBeNull(); });
});

describe('isClosedMonth', () => {
  const dec12 = Date.UTC(2026, 11, 12);
  it('only a month that has ended can be run', () => {
    expect(isClosedMonth('2026-11', dec12)).toBe(true);
    expect(isClosedMonth('2026-12', dec12)).toBe(false);
    expect(isClosedMonth('2027-01', dec12)).toBe(false);
    expect(isClosedMonth('2026-12', Date.UTC(2027, 0, 1))).toBe(true);
    expect(isClosedMonth('nope', dec12)).toBe(false);
    expect(isClosedMonth('2026-13', dec12)).toBe(false);
  });
});

describe('month order', () => {
  it('nextMonth rolls over the year', () => {
    expect(nextMonth('2026-11')).toBe('2026-12'); expect(nextMonth('2026-12')).toBe('2027-01'); expect(nextMonth('2027-01')).toBe('2027-02');
    expect(() => nextMonth('x')).toThrow();
  });
  it('the first run can be any closed month', () => { expect(runOrderError('2027-03', [])).toBeNull(); });
  it('the next month after an approved one is allowed; skipping is not', () => {
    const runs = [{ month: '2027-01', status: 'approved' }];
    expect(runOrderError('2027-02', runs)).toBeNull();
    expect(runOrderError('2027-03', runs)).toMatch(/Run 2027-02 first/);
    expect(runOrderError('2026-12', runs)).toMatch(/earlier than 2027-01/);
  });
  it('an unapproved earlier month blocks the next one', () => {
    expect(runOrderError('2027-02', [{ month: '2027-01', status: 'draft' }])).toMatch(/2027-01 is not approved yet/);
    expect(runOrderError('2027-02', [{ month: '2027-01', status: 'computing' }])).toMatch(/not approved yet/);
  });
  it('a draft can be run again, an approved month cannot', () => {
    expect(runOrderError('2027-01', [{ month: '2027-01', status: 'draft' }])).toBeNull();
    expect(runOrderError('2027-01', [{ month: '2027-01', status: 'computing' }])).toBeNull();
    expect(runOrderError('2027-01', [{ month: '2027-01', status: 'approved' }])).toMatch(/already approved/);
    expect(runOrderError('2027-02', [{ month: '2027-01', status: 'approved' }, { month: '2027-02', status: 'draft' }])).toBeNull();
  });
});
