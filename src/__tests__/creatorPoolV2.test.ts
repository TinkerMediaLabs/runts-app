import { computePoolV2, allocate, bandOf, DEFAULT_PARAMS_V2, validateV2, type RunInputV2, type StoryInputV2 } from '../../amplify/functions/creator-pool/core2';
const golden = require('./fixtures/creatorPoolV2Golden.json') as { stories: StoryInputV2[]; expected: Record<string, { listening: number; newStory: number; bonus: number; total: number; band: string }>; bands: number[] };

const payees = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'].map(id => ({ payeeId: id, agreementSigned: true, taxOnFile: true, payoutReady: true }));
const run = (over: Partial<RunInputV2> = {}): RunInputV2 => ({ netRevenueCents: 2000000, stories: golden.stories, payees, ...over });
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('v2 against the royalty model spreadsheet', () => {
  const r = computePoolV2(run());
  it('pays out the whole pool to the cent', () => {
    expect(r.poolCents).toBe(600000);
    expect(sum(r.lines.map(l => l.amountCents)) + r.unallocatedCents).toBe(600000);
    expect(r.unallocatedCents).toBe(0);
  });
  it('matches the spreadsheet for every story, in every layer, within 3 cents', () => {
    for (const l of r.lines) {
      const e = golden.expected[l.storyId];
      expect(l.band).toBe(e.band);
      expect(Math.abs(l.listeningCents / 100 - e.listening)).toBeLessThanOrEqual(0.03);
      expect(Math.abs(l.newStoryCents / 100 - e.newStory)).toBeLessThanOrEqual(0.03);
      expect(Math.abs(l.bonusCents / 100 - e.bonus)).toBeLessThanOrEqual(0.03);
      expect(Math.abs(l.amountCents / 100 - e.total)).toBeLessThanOrEqual(0.05);
    }
  });
  it('matches the band shares', () => {
    r.bands.forEach((b, i) => expect(Math.abs(b.shareBp / 10000 - golden.bands[i])).toBeLessThan(0.0002));
  });
  it('Runts-owned stories earn Listening only', () => {
    for (const id of ['s14', 's15']) {
      const l = r.lines.find(x => x.storyId === id)!;
      expect(l.payeeId).toBeNull();
      expect(l.newStoryCents).toBe(0); expect(l.bonusCents).toBe(0); expect(l.listeningCents).toBeGreaterThan(0);
    }
    expect(r.runtsKeepsCents).toBe(r.lines.filter(l => !l.payeeId).reduce((t, l) => t + l.amountCents, 0));
  });
  it('an author gets New-story payments for at most 2 stories a month', () => {
    expect(r.lines.filter(l => l.payeeId === 'a1' && l.newStoryCents > 0).length).toBe(2);
  });
  it('a story with a weak window average gets no New-story payment', () => {
    expect(r.lines.find(l => l.storyId === 's08')!.newStoryCents).toBe(0);
  });
  it('a story with too few window listeners gets none, and 10 is enough', () => {
    const base = golden.stories.find(s => s.storyId === 's10')!;
    const with9 = computePoolV2(run({ stories: golden.stories.map(s => s.storyId === 's10' ? { ...s, window: { ...s.window!, listeners: 9 } } : s) }));
    const with10 = computePoolV2(run({ stories: golden.stories.map(s => s.storyId === 's10' ? { ...s, window: { ...s.window!, listeners: 10 } } : s) }));
    expect(base.window!.listeners).toBe(12);
    expect(with9.lines.find(l => l.storyId === 's10')!.newStoryCents).toBe(0);
    expect(with10.lines.find(l => l.storyId === 's10')!.newStoryCents).toBeGreaterThan(0);
  });
  it('places are 1, 2, 3 inside a band and no more', () => {
    for (const band of ['Short', 'Medium', 'Long']) {
      const places = r.lines.filter(l => l.band === band && l.bonusPlace > 0).map(l => l.bonusPlace).sort();
      expect(places).toEqual([1, 2, 3].slice(0, places.length));
    }
  });
});

describe('v2 rules', () => {
  it('the same input always gives the same answer', () => { expect(computePoolV2(run())).toEqual(computePoolV2(run())); });
  it('story order in the input does not matter', () => {
    const a = computePoolV2(run()), b = computePoolV2(run({ stories: [...golden.stories].reverse() }));
    expect(b.lines.map(l => [l.storyId, l.amountCents])).toEqual(a.lines.map(l => [l.storyId, l.amountCents]));
  });
  it('the cap of $100 per story leaves the rest to Listening', () => {
    const r = computePoolV2(run({ netRevenueCents: 20000000 }));        // a big month: the New-story pool per story would be over $100
    expect(Math.max(...r.lines.map(l => l.newStoryCents))).toBe(10000);
    expect(r.unspentNewCents).toBeGreaterThan(0);
    expect(sum(r.lines.map(l => l.amountCents))).toBe(r.poolCents);
  });
  it('with no activity nothing is paid and the pool is unallocated', () => {
    const quiet = golden.stories.map(s => ({ ...s, month: Object.fromEntries(Object.keys(s.month).map(k => [k, 0])) as any, window: undefined }));
    const r = computePoolV2(run({ stories: quiet }));
    expect(r.unallocatedCents).toBe(r.poolCents);
    expect(sum(r.lines.map(l => l.amountCents))).toBe(0);
  });
  it('a band with no stories takes no money; the others share it', () => {
    const noLong = golden.stories.filter(s => (s.durationSeconds ?? 0) <= 3000);
    const r = computePoolV2(run({ stories: noLong }));
    expect(r.bands.find(b => b.band === 'Long')!.listeningCents).toBe(0);
    expect(sum(r.lines.map(l => l.amountCents)) + r.unallocatedCents).toBe(r.poolCents);
  });
  it('fresh activity earns the multiplier', () => {
    const base: StoryInputV2 = { storyId: 'x', payeeId: 'a1', durationSeconds: 600, month: { listeners: 10, listenersWin: 0, ratingsN: 0, ratingsSum: 0, ratingsNWin: 0, ratingsSumWin: 0, commenters: 0, commentersWin: 0, sharers: 0, sharersWin: 0 } };
    const fresh = { ...base, storyId: 'y', month: { ...base.month, listenersWin: 10 } };
    const r = computePoolV2({ netRevenueCents: 100000, stories: [base, fresh], payees });
    expect(r.lines.find(l => l.storyId === 'y')!.pointsMicro).toBe(15 * r.lines.find(l => l.storyId === 'x')!.pointsMicro / 10);
  });
  it('a rating of 8 earns 0.8 points', () => {
    const s: StoryInputV2 = { storyId: 'x', payeeId: 'a1', durationSeconds: 600, month: { listeners: 0, listenersWin: 0, ratingsN: 1, ratingsSum: 8, ratingsNWin: 0, ratingsSumWin: 0, commenters: 0, commentersWin: 0, sharers: 0, sharersWin: 0 } };
    expect(computePoolV2({ netRevenueCents: 100000, stories: [s], payees }).lines[0].pointsMicro).toBe(800000);
  });
  it('a story pointing at an unknown payee is not paid (Runts keeps it)', () => {
    const r = computePoolV2(run({ stories: [{ ...golden.stories[0], payeeId: 'nobody' }], payees }));
    expect(r.lines[0].payeeId).toBeNull();
  });
  it('statements hold payees missing paperwork and carry small balances', () => {
    const r = computePoolV2(run({ payees: payees.map(p => p.payeeId === 'a2' ? { ...p, taxOnFile: false } : p) }));
    expect(r.statements.find(s => s.payeeId === 'a2')!.status).toBe('held');
    expect(r.statements.find(s => s.payeeId === 'a8')!.status).toBe('payable');
    expect(computePoolV2(run({ netRevenueCents: 20000 })).statements.some(s => s.status === 'carried')).toBe(true);
  });
  it('validates', () => {
    expect(validateV2(run({ netRevenueCents: -1 }))).toMatch(/Net revenue/);
    expect(validateV2(run({ params: { bandFixedBp: [5000, 5000, 5000] } }))).toMatch(/Band shares/);
    expect(validateV2(run({ params: { newStoryBp: 6000, bonusBp: 6000 } }))).toMatch(/exceed/);
    expect(validateV2(run({ stories: [golden.stories[0], golden.stories[0]] }))).toMatch(/twice/);
  });
});

describe('helpers', () => {
  it('allocate splits exactly, largest remainder first', () => {
    expect(allocate(10n, [1n, 1n, 1n])).toEqual([4n, 3n, 3n]);
    expect(allocate(0n, [1n])).toEqual([0n]);
    expect(allocate(5n, [0n, 0n])).toEqual([0n, 0n]);
    expect(allocate(100n, [3n, 1n]).reduce((a, b) => a + b, 0n)).toBe(100n);
  });
  it('bands by length, unknown length is Medium', () => {
    expect(bandOf(1200, DEFAULT_PARAMS_V2)).toBe('Short');
    expect(bandOf(1201, DEFAULT_PARAMS_V2)).toBe('Medium');
    expect(bandOf(3000, DEFAULT_PARAMS_V2)).toBe('Medium');
    expect(bandOf(3001, DEFAULT_PARAMS_V2)).toBe('Long');
    expect(bandOf(null, DEFAULT_PARAMS_V2)).toBe('Medium');
  });
});
