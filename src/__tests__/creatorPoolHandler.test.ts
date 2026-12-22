jest.mock('../../amplify/functions/shared/mfa', () => ({ requireMfa: jest.fn(), requireAdminMfa: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../amplify/functions/creator-pool/store', () => ({
  readRuns: jest.fn(), readMonthTotals: jest.fn(), readStoryPoolFields: jest.fn(), readPayees: jest.fn(),
  readCarriedOut: jest.fn(), replaceRun: jest.fn(), approveRun: jest.fn(),
  readPoolMonthRows: jest.fn(), readStoryDurations: jest.fn(), scanListenMonth: jest.fn(),
  readActivityMonth: jest.fn(), readPoolMonthCounters: jest.fn(), readStoryFactsV2: jest.fn(), replaceRunV2: jest.fn(),
}));
import * as store from '../../amplify/functions/creator-pool/store';
import { handler } from '../../amplify/functions/creator-pool/handler';

const s = store as jest.Mocked<typeof store>;
const admin = { groups: ['admin'], username: 'randy' };
const ev = (args: any, identity: any = admin) => ({ identity: identity === null ? undefined : identity, arguments: args });
// These tests cover the original (formula 1) calculation, which stays available for re-running earlier months. Formula 2 is in creatorPoolHandler2.test.ts.
const run = (over: any = {}) => ev({ action: 'run', month: '2026-11', netRevenueCents: 192300, formula: 1, ...over });
const ok = { agreementSigned: true, taxOnFile: true, payoutReady: true };

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2026-12-13T12:00:00Z'));
  s.readRuns.mockResolvedValue([]);
  s.readMonthTotals.mockResolvedValue([{ storyId: 'a1', qualified: 100 }, { storyId: 'b1', qualified: 300 }, { storyId: 'z0', qualified: 0 }]);
  s.readStoryPoolFields.mockResolvedValue({ a1: { payeeId: 'ann', audioBy: 'AUTHOR' }, b1: { payeeId: 'bob', audioBy: null } });
  s.readPayees.mockResolvedValue([{ payeeId: 'ann', ...ok }, { payeeId: 'bob', ...ok }]);
  s.readCarriedOut.mockResolvedValue({});
  s.replaceRun.mockResolvedValue(undefined);
  s.approveRun.mockResolvedValue(true);
});
afterEach(() => jest.useRealTimers());

describe('creatorPool run', () => {
  it('calculates a draft and saves it', async () => {
    const out = JSON.parse(await handler(run()));
    expect(out).toMatchObject({ month: '2026-11', status: 'draft', poolCents: 57690, stories: 2, payees: 2, payable: 2, held: 0 });
    const [meta, result] = s.replaceRun.mock.calls[0] as any[];
    expect(meta).toMatchObject({ month: '2026-11', netRevenueCents: 192300, poolBp: 3000 });
    expect(result.lines.reduce((t: number, l: any) => t + l.amountCents, 0)).toBe(57690);
  });
  it('leaves out stories with no qualified listening', async () => {
    await handler(run());
    expect(s.readStoryPoolFields).toHaveBeenCalledWith(['a1', 'b1']);
  });
  it('refuses anyone who is not an admin, before reading anything', async () => {
    await expect(handler(run({}))).resolves.toBeDefined();
    jest.clearAllMocks();
    await expect(handler(ev({ action: 'run', month: '2026-11', netRevenueCents: 1 }, { groups: [], username: 'x' }))).rejects.toThrow('Admins only');
    await expect(handler(ev({ action: 'run', month: '2026-11', netRevenueCents: 1 }, null))).rejects.toThrow('Admins only');
    expect(s.readRuns).not.toHaveBeenCalled();
  });
  it('refuses a month that has not ended, or is not a month', async () => {
    await expect(handler(run({ month: '2026-12' }))).rejects.toThrow('has not ended');
    await expect(handler(run({ month: 'December' }))).rejects.toThrow('has not ended');
    expect(s.replaceRun).not.toHaveBeenCalled();
  });
  it('refuses revenue that is not whole cents', async () => {
    for (const bad of [-1, 10.5, '100', null, undefined, NaN]) await expect(handler(run({ netRevenueCents: bad }))).rejects.toThrow('whole number of cents');
    expect(s.replaceRun).not.toHaveBeenCalled();
  });
  it('refuses an approved month, a skipped month and an unapproved earlier month', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-11', status: 'approved' }]);
    await expect(handler(run())).rejects.toThrow('already approved');
    s.readRuns.mockResolvedValue([{ month: '2026-09', status: 'approved' }]);
    await expect(handler(run())).rejects.toThrow('Run 2026-10 first');
    s.readRuns.mockResolvedValue([{ month: '2026-10', status: 'draft' }]);
    await expect(handler(run())).rejects.toThrow('not approved yet');
    expect(s.replaceRun).not.toHaveBeenCalled();
  });
  it('carries in what rolled forward from the approved month before', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-10', status: 'approved' }]);
    s.readCarriedOut.mockResolvedValue({ ann: 1000 });
    await handler(run());
    expect(s.readCarriedOut).toHaveBeenCalledWith('2026-10');
    const result = (s.replaceRun.mock.calls[0] as any[])[1];
    expect(result.statements.find((x: any) => x.payeeId === 'ann').carriedInCents).toBe(1000);
  });
  it('a draft of the same month can be run again, and carries from the month before it', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-10', status: 'approved' }, { month: '2026-11', status: 'draft' }]);
    await handler(run());
    expect(s.readCarriedOut).toHaveBeenCalledWith('2026-10');
    expect(s.replaceRun).toHaveBeenCalledTimes(1);
  });
  it('reports held payees', async () => {
    s.readPayees.mockResolvedValue([{ payeeId: 'ann', ...ok }, { payeeId: 'bob', agreementSigned: true, taxOnFile: false, payoutReady: true }]);
    expect(JSON.parse(await handler(run()))).toMatchObject({ payable: 1, held: 1 });
  });
  it('a story whose Story row is missing is Runts-owned, not a crash', async () => {
    s.readStoryPoolFields.mockResolvedValue({});
    const out = JSON.parse(await handler(run()));
    expect(out).toMatchObject({ payees: 0 });
    expect(out.runtsKeepsCents).toBe(57690);
  });
});

describe('creatorPool approve', () => {
  it('approves a finished draft', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-11', status: 'draft' }]);
    expect(JSON.parse(await handler(ev({ action: 'approve', month: '2026-11' })))).toEqual({ month: '2026-11', status: 'approved' });
    expect(s.approveRun).toHaveBeenCalledWith('2026-11', 'randy', expect.any(String));
  });
  it('does not approve a run that is still computing, already approved, or missing', async () => {
    for (const status of ['computing', 'approved']) {
      s.readRuns.mockResolvedValue([{ month: '2026-11', status }]);
      await expect(handler(ev({ action: 'approve', month: '2026-11' }))).rejects.toThrow('cannot be approved');
    }
    s.readRuns.mockResolvedValue([]);
    await expect(handler(ev({ action: 'approve', month: '2026-11' }))).rejects.toThrow('cannot be approved');
    expect(s.approveRun).not.toHaveBeenCalled();
  });
  it('reports a lost race', async () => {
    s.readRuns.mockResolvedValue([{ month: '2026-11', status: 'draft' }]);
    s.approveRun.mockResolvedValue(false);
    await expect(handler(ev({ action: 'approve', month: '2026-11' }))).rejects.toThrow('could not be approved');
  });
  it('only admins approve', async () => {
    await expect(handler(ev({ action: 'approve', month: '2026-11' }, { groups: ['user'] }))).rejects.toThrow('Admins only');
  });
  it('refuses an unknown action', async () => {
    await expect(handler(ev({ action: 'pay', month: '2026-11' }))).rejects.toThrow('Unknown action');
  });
});

describe('creatorPool audit', () => {
  const row = (storyId: string, sittings: Record<string, number>, month = '2026-11') => ({ storyId, month, sittings: JSON.stringify(sittings), totalSeconds: Object.values(sittings).reduce((a, b) => a + b, 0) });
  const audit = (over: any = {}, identity: any = admin) => ev({ action: 'audit', month: '2026-11', ...over }, identity);
  beforeEach(() => {
    s.readStoryDurations.mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map(id => [id, 3600])));
    s.scanListenMonth.mockImplementation(async (_m: string, _d: number, onItems: any) => { await onItems([row('a1', { s1aaaaaaa: 400 }), row('a1', { s1bbbbbbb: 400 }), row('b1', { s1aaaaaaa: 400 })]); });
    s.readPoolMonthRows.mockResolvedValue([{ storyId: 'a1', qualified: 2, seconds: 800 }, { storyId: 'b1', qualified: 1, seconds: 400 }]);
    s.readActivityMonth.mockResolvedValue([]);
    s.readPoolMonthCounters.mockResolvedValue([{ storyId: 'a1', listeners: 2 }, { storyId: 'b1', listeners: 1 }]);
    s.readStoryFactsV2.mockResolvedValue({});
  });
  it('v2: recounts listeners and activity, and finds a rating that was not counted', async () => {
    const listen = (id: string, storyId: string) => ({ id, storyId, month: '2026-11', sittings: JSON.stringify({ s1aaaaaaa: 400 }), totalSeconds: 400 });
    s.scanListenMonth.mockImplementation(async (_m: string, _d: number, onItems: any) => { await onItems([listen('u1#a1#2026-11', 'a1'), listen('u2#a1#2026-11', 'a1')]); });
    s.readPoolMonthRows.mockResolvedValue([{ storyId: 'a1', qualified: 2, seconds: 800 }]);
    s.readActivityMonth.mockResolvedValue([{ id: 'u1#a1#2026-11', storyId: 'a1', rating: 8, ratedAt: '2026-11-05T00:00:00.000Z', commentIds: [], counted: null }]);
    s.readStoryFactsV2.mockResolvedValue({ a1: { payeeId: 'ann', durationSeconds: 3600, liveAt: '2026-11-01T00:00:00.000Z', publishedAt: null } });
    s.readPoolMonthCounters.mockResolvedValue([{ storyId: 'a1', listeners: 2 }]);          // the rating of 8 never reached the totals
    const out = JSON.parse(await handler(audit()));
    expect(out.ok).toBe(true);                                                              // the original counters match
    expect(out.v2).toMatchObject({ ok: false, activityRows: 1, listenerRowsQualified: 2, ledgerDrift: 1, understated: { count: 1 } });
    expect(out.v2.understated.items.map((d: any) => d.field)).toEqual(['ratingsN', 'ratingsSum', 'ratingsNWin', 'ratingsSumWin']);
  });
  it('reports a clean month and writes nothing', async () => {
    const out = JSON.parse(await handler(audit()));
    expect(out).toMatchObject({ month: '2026-11', ok: true, rowsScanned: 3, storiesChecked: 2, monthClosed: true, recomputed: { qualified: 3, seconds: 1200 }, stored: { qualified: 3, seconds: 1200 } });
    expect(s.replaceRun).not.toHaveBeenCalled(); expect(s.approveRun).not.toHaveBeenCalled();
  });
  it('reports listening that the stored totals missed', async () => {
    s.readPoolMonthRows.mockResolvedValue([{ storyId: 'a1', qualified: 1, seconds: 400 }, { storyId: 'b1', qualified: 1, seconds: 400 }]);
    const out = JSON.parse(await handler(audit()));
    expect(out.ok).toBe(false);
    expect(out.understated).toMatchObject({ count: 1, items: [{ storyId: 'a1', storedQualified: 1, recomputedQualified: 2 }] });
  });
  it('asks for each story length once, even across pages', async () => {
    s.scanListenMonth.mockImplementation(async (_m: string, _d: number, onItems: any) => { await onItems([row('a1', { s1aaaaaaa: 400 })]); await onItems([row('a1', { s1bbbbbbb: 400 })]); });
    await handler(audit());
    expect(s.readStoryDurations).toHaveBeenCalledTimes(1);
    expect(s.readStoryDurations).toHaveBeenCalledWith(['a1']);
  });
  it('can check a month that is still open and says so', async () => {
    expect(JSON.parse(await handler(audit({ month: '2026-12' }))).monthClosed).toBe(false);
  });
  it('gives the scan a deadline well inside the function timeout', async () => {
    await handler(audit());
    const deadline = s.scanListenMonth.mock.calls[0][1] as number;
    expect(deadline - Date.now()).toBeLessThanOrEqual(240_000);
    expect(deadline - Date.now()).toBeGreaterThan(0);
  });
  it('refuses non-admins before reading anything, and bad months', async () => {
    await expect(handler(audit({}, { groups: [], username: 'x' }))).rejects.toThrow('Admins only');
    expect(s.scanListenMonth).not.toHaveBeenCalled();
    await expect(handler(audit({ month: 'November' }))).rejects.toThrow('Use a month like');
    await expect(handler(audit({ month: '2026-13' }))).rejects.toThrow('Use a month like');
  });
  it('passes on a scan that ran out of time instead of reporting a partial result', async () => {
    s.scanListenMonth.mockRejectedValue(new Error('too large'));
    await expect(handler(audit())).rejects.toThrow('too large');
  });
});
