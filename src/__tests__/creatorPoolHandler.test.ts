jest.mock('../../amplify/functions/creator-pool/store', () => ({
  readRuns: jest.fn(), readMonthTotals: jest.fn(), readStoryPoolFields: jest.fn(), readPayees: jest.fn(),
  readCarriedOut: jest.fn(), replaceRun: jest.fn(), approveRun: jest.fn(),
}));
import * as store from '../../amplify/functions/creator-pool/store';
import { handler } from '../../amplify/functions/creator-pool/handler';

const s = store as jest.Mocked<typeof store>;
const admin = { groups: ['admin'], username: 'randy' };
const ev = (args: any, identity: any = admin) => ({ identity: identity === null ? undefined : identity, arguments: args });
const run = (over: any = {}) => ev({ action: 'run', month: '2026-11', netRevenueCents: 192300, ...over });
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
