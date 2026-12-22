jest.mock('../../amplify/functions/shared/mfa', () => ({ requireMfa: jest.fn(), requireAdminMfa: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../amplify/functions/creator-pool/store', () => ({
  readRuns: jest.fn(), readPayees: jest.fn(), readCarriedOut: jest.fn(), replaceRun: jest.fn(), replaceRunV2: jest.fn(),
  readPoolMonthCounters: jest.fn(), readStoryFactsV2: jest.fn(), approveRun: jest.fn(),
}));
import * as store from '../../amplify/functions/creator-pool/store';
import { handler } from '../../amplify/functions/creator-pool/handler';

const s = store as jest.Mocked<typeof store>;
const admin = { groups: ['admin'], username: 'randy' };
const ev = (args: any) => ({ identity: admin, arguments: args });
const run = (over: any = {}) => ev({ action: 'run', month: '2026-12', netRevenueCents: 1000000, ...over });
const ok = { agreementSigned: true, taxOnFile: true, payoutReady: true };

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2027-01-05T12:00:00Z'));
  s.readRuns.mockResolvedValue([]);
  s.readPayees.mockResolvedValue([{ payeeId: 'ann', ...ok }]);
  s.readCarriedOut.mockResolvedValue({});
  s.replaceRunV2.mockResolvedValue(undefined);
  s.readPoolMonthCounters.mockImplementation(async (m: string) => m === '2026-12'
    ? [{ storyId: 'a1', listeners: 30, listenersWin: 12, ratingsN: 8, ratingsSum: 64, ratingsNWin: 6, ratingsSumWin: 48 }, { storyId: 'r1', listeners: 10 }]
    : [{ storyId: 'a1', listenersWin: 4, ratingsNWin: 1, ratingsSumWin: 8 }]);
  s.readStoryFactsV2.mockResolvedValue({
    a1: { payeeId: 'ann', durationSeconds: 900, liveAt: '2026-11-20T01:00:00.000Z', publishedAt: null },
    r1: { payeeId: null, durationSeconds: 3600, liveAt: '2026-01-01T00:00:00.000Z', publishedAt: null },
  });
});
afterEach(() => jest.useRealTimers());

describe('creatorPool run, formula 2 (the default)', () => {
  it('reads this month and the month before, and saves a v2 draft that adds up', async () => {
    const out = JSON.parse(await handler(run()));
    expect(s.readPoolMonthCounters).toHaveBeenCalledWith('2026-12');
    expect(s.readPoolMonthCounters).toHaveBeenCalledWith('2026-11');
    expect(s.replaceRun).not.toHaveBeenCalled();
    expect(out).toMatchObject({ month: '2026-12', status: 'draft', formula: 2, poolCents: 300000, stories: 2 });
    expect(out.newStoryPaidCents + out.bonusPaidCents + out.listeningCents).toBe(out.poolCents);
    const [meta, result] = s.replaceRunV2.mock.calls[0] as any[];
    expect(meta).toMatchObject({ month: '2026-12', netRevenueCents: 1000000 });
    expect(result.lines.reduce((t: number, l: any) => t + l.amountCents, 0) + result.unallocatedCents).toBe(300000);
  });
  it("a story whose window ends this month gets its two-month window totals", async () => {
    await handler(run());
    const line = (s.replaceRunV2.mock.calls[0] as any[])[1].lines.find((l: any) => l.storyId === 'a1');
    expect(line).toMatchObject({ windowEndsThisMonth: true, windowListeners: 16, windowRatingsN: 7, windowRatingsSum: 56 });
  });
  it('a Runts-owned story earns Listening money that Runts keeps', async () => {
    await handler(run());
    const r = (s.replaceRunV2.mock.calls[0] as any[])[1];
    expect(r.lines.find((l: any) => l.storyId === 'r1')).toMatchObject({ payeeId: null, newStoryCents: 0, bonusCents: 0 });
    expect(r.runtsKeepsCents).toBeGreaterThan(0);
  });
  it('settings can be changed for one run and are saved in the result', async () => {
    await handler(run({ paramsJson: JSON.stringify({ newCapCents: 5000 }), poolBp: 2500 }));
    const r = (s.replaceRunV2.mock.calls[0] as any[])[1];
    expect(r.params).toMatchObject({ newCapCents: 5000, poolBp: 2500, bonusBp: 1500 });
    expect(r.poolCents).toBe(250000);
  });
  it('refuses settings that are not valid', async () => {
    await expect(handler(run({ paramsJson: '{oops' }))).rejects.toThrow('not valid JSON');
    await expect(handler(run({ paramsJson: JSON.stringify({ bandFixedBp: [1, 2, 3] }) }))).rejects.toThrow('Band shares');
    await expect(handler(run({ paramsJson: JSON.stringify({ newStoryBp: 7000, bonusBp: 7000 }) }))).rejects.toThrow('exceed');
    expect(s.replaceRunV2).not.toHaveBeenCalled();
  });
  it('keeps the same rules as before: admins only, closed month, in order, carried balances', async () => {
    await expect(handler({ identity: { groups: [] }, arguments: { action: 'run', month: '2026-12', netRevenueCents: 1 } })).rejects.toThrow('Admins only');
    await expect(handler(run({ month: '2027-01' }))).rejects.toThrow('has not ended');
    s.readRuns.mockResolvedValue([{ month: '2026-12', status: 'approved' }]);
    await expect(handler(run())).rejects.toThrow('already approved');
    s.readRuns.mockResolvedValue([{ month: '2026-11', status: 'approved' }]);
    s.readCarriedOut.mockResolvedValue({ ann: 1500 });
    await handler(run());
    expect(s.readCarriedOut).toHaveBeenCalledWith('2026-11');
    expect((s.replaceRunV2.mock.calls[0] as any[])[1].statements[0].carriedInCents).toBe(1500);
  });
});

describe('creatorPool preview', () => {
  const preview = (over: any = {}) => ev({ action: 'preview', month: '2026-12', netRevenueCents: 1000000, ...over });
  it('calculates without saving anything', async () => {
    const out = JSON.parse(await handler(preview()));
    expect(out).toMatchObject({ preview: true, month: '2026-12', monthClosed: true, formula: 2, poolCents: 300000, stories: 2 });
    expect(out.newStoryPaidCents + out.bonusPaidCents + out.listeningCents).toBe(300000);
    expect(out.lines).toHaveLength(2);
    expect(s.replaceRunV2).not.toHaveBeenCalled();
    expect(s.replaceRun).not.toHaveBeenCalled();
  });
  it('works for a month that has not ended and ignores the run-order rules', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-09', status: 'approved' }, { month: '2026-11', status: 'draft' }]);
    const out = JSON.parse(await handler(preview({ month: '2027-01' })));
    expect(out).toMatchObject({ preview: true, month: '2027-01', monthClosed: false });
    expect(s.replaceRunV2).not.toHaveBeenCalled();
  });
  it('carries in only from the latest approved earlier month', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-10', status: 'approved' }, { month: '2026-11', status: 'draft' }]);
    await handler(preview());
    expect(s.readCarriedOut).toHaveBeenCalledWith('2026-10');
  });
  it('uses the settings it is given and refuses bad ones', async () => {
    const out = JSON.parse(await handler(preview({ poolBp: 2000 })));
    expect(out.poolCents).toBe(200000);
    expect(out.params.poolBp).toBe(2000);
    await expect(handler(preview({ paramsJson: JSON.stringify({ bandFixedBp: [1, 2, 3] }) }))).rejects.toThrow('Band shares');
  });
  it('is for admins only and needs a real month and whole cents', async () => {
    await expect(handler({ identity: { groups: [] }, arguments: { action: 'preview', month: '2026-12', netRevenueCents: 1 } })).rejects.toThrow('Admins only');
    await expect(handler(preview({ month: 'Dec' }))).rejects.toThrow('Use a month');
    await expect(handler(preview({ netRevenueCents: 10.5 }))).rejects.toThrow('whole number of cents');
  });
  it('shows at most 100 stories but reports how many there are', async () => {
    const rows = Array.from({ length: 130 }, (_, i) => ({ storyId: `s${String(i).padStart(3, '0')}`, listeners: i + 1 }));
    s.readPoolMonthCounters.mockImplementation(async (m: string) => (m === '2026-12' ? rows : []));
    s.readStoryFactsV2.mockResolvedValue({});
    const out = JSON.parse(await handler(preview()));
    expect(out.stories).toBe(130);
    expect(out.lines).toHaveLength(100);
    expect(out.linesShown).toBe(100);
  });
});
