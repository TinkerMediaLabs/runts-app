jest.mock('../../amplify/functions/creator-admin/store', () => ({
  addToCreatorGroup: jest.fn(), createLogin: jest.fn(), emailBelongsToOtherPayee: jest.fn(), loginOfPayee: jest.fn(), payeeRow: jest.fn(),
  readStoryPayee: jest.fn(), saveLink: jest.fn(), usersByEmail: jest.fn(), writeStoryPayee: jest.fn(),
}));
jest.mock('../../amplify/functions/creator-portal/store', () => ({
  approvedMonths: jest.fn(), payeeIdOfLogin: jest.fn(), payeeStoryIds: jest.fn(), readCurrent: jest.fn(), readLines: jest.fn(),
  readPayee: jest.fn(), readStatements: jest.fn(), readTitles: jest.fn(), readPayouts: jest.fn(),
}));
jest.mock('../../amplify/functions/shared/mfa', () => ({ requireMfa: jest.fn(), requireAdminMfa: jest.fn() }));
import * as mfa from '../../amplify/functions/shared/mfa';
import * as admin from '../../amplify/functions/creator-admin/store';
import * as portal from '../../amplify/functions/creator-portal/store';
import { handler as adminHandler } from '../../amplify/functions/creator-admin/handler';
import { handler as portalHandler } from '../../amplify/functions/creator-portal/handler';

const M = mfa as jest.Mocked<typeof mfa>;
const A = admin as jest.Mocked<typeof admin>;
const P = portal as jest.Mocked<typeof portal>;
const adminId = { groups: ['admin'], username: 'randy' };
const call = (args: any, identity: any = adminId) => adminHandler({ identity, arguments: args });

beforeEach(() => {
  jest.resetAllMocks();
  M.requireMfa.mockResolvedValue(undefined);
  M.requireAdminMfa.mockResolvedValue(undefined);
  A.payeeRow.mockResolvedValue({ id: 'p1', name: 'Ann', email: null });
  A.loginOfPayee.mockResolvedValue(null);
  A.emailBelongsToOtherPayee.mockResolvedValue(false);
  A.usersByEmail.mockResolvedValue([]);
  A.createLogin.mockResolvedValue('sub-new');
  A.readStoryPayee.mockResolvedValue({ exists: true, payeeId: null });
  A.writeStoryPayee.mockResolvedValue(true);
});

describe('creatorAdmin', () => {
  it('admins only, before reading anything', async () => {
    await expect(call({ action: 'invite', payeeId: 'p1', email: 'a@x.com' }, { groups: ['creator'] })).rejects.toThrow('Admins only');
    await expect(call({ action: 'invite' }, null)).rejects.toThrow('Admins only');
    expect(A.payeeRow).not.toHaveBeenCalled();
  });
  it('an admin without two-step sign-in is turned away before anything is read', async () => {
    M.requireAdminMfa.mockRejectedValue(new Error('MFA_REQUIRED: Turn on two-step sign-in in the admin site first.'));
    await expect(call({ action: 'invite', payeeId: 'p1', email: 'a@x.com' }, { groups: ['admin'], sub: 'sub-admin' })).rejects.toThrow('MFA_REQUIRED');
    expect(M.requireAdminMfa).toHaveBeenCalledWith('sub-admin');
    expect(A.payeeRow).not.toHaveBeenCalled();
  });
  it('invite: creates the login, puts it in the creator group and links it', async () => {
    const out = JSON.parse(await call({ action: 'invite', payeeId: 'p1', email: 'Ann@X.com' }));
    expect(out).toEqual({ payeeId: 'p1', email: 'ann@x.com', result: 'invited' });
    expect(A.createLogin).toHaveBeenCalledWith('ann@x.com', false);
    expect(A.addToCreatorGroup).toHaveBeenCalledWith('ann@x.com');
    expect(A.saveLink).toHaveBeenCalledWith(expect.objectContaining({ sub: 'sub-new', payeeId: 'p1', email: 'ann@x.com' }));
  });
  it('invite: links an existing app account without creating another', async () => {
    A.usersByEmail.mockResolvedValue([{ username: 'u-9', sub: 'sub-9', status: 'CONFIRMED', emailVerified: true }]);
    const out = JSON.parse(await call({ action: 'invite', payeeId: 'p1', email: 'ann@x.com' }));
    expect(out.result).toBe('linked-existing-account');
    expect(A.createLogin).not.toHaveBeenCalled();
    expect(A.addToCreatorGroup).toHaveBeenCalledWith('u-9');
    expect(A.saveLink).toHaveBeenCalledWith(expect.objectContaining({ sub: 'sub-9' }));
  });
  it('invite: resends to a login that was never used', async () => {
    A.loginOfPayee.mockResolvedValue({ sub: 'sub-1', email: 'ann@x.com' });
    A.usersByEmail.mockResolvedValue([{ username: 'u-1', sub: 'sub-1', status: 'FORCE_CHANGE_PASSWORD', emailVerified: true }]);
    expect(JSON.parse(await call({ action: 'invite', payeeId: 'p1', email: 'ann@x.com' })).result).toBe('resent');
    expect(A.createLogin).toHaveBeenCalledWith('ann@x.com', true);
    expect(A.saveLink).not.toHaveBeenCalled();
  });
  it('invite: refusals write nothing', async () => {
    A.payeeRow.mockResolvedValue(null);
    await expect(call({ action: 'invite', payeeId: 'p1', email: 'a@x.com' })).rejects.toThrow('does not exist');
    await expect(call({ action: 'invite', payeeId: 'bad id', email: 'a@x.com' })).rejects.toThrow('Not a valid payee');
    await expect(call({ action: 'invite', payeeId: 'p1', email: 'nope' })).rejects.toThrow('valid email');
    expect(A.createLogin).not.toHaveBeenCalled(); expect(A.saveLink).not.toHaveBeenCalled(); expect(A.addToCreatorGroup).not.toHaveBeenCalled();
  });
  it('setStoryPayee: refuses a payee that does not exist, so a typo can never send a share to nowhere', async () => {
    A.payeeRow.mockResolvedValue(null);
    await expect(call({ action: 'setStoryPayee', storyId: 's1', payeeId: 'ghost', audioBy: 'AUTHOR' })).rejects.toThrow('does not exist');
    expect(A.writeStoryPayee).not.toHaveBeenCalled();
  });
  it('setStoryPayee: writes from what the story holds now', async () => {
    A.readStoryPayee.mockResolvedValue({ exists: true, payeeId: 'p0' });
    await call({ action: 'setStoryPayee', storyId: 's1', payeeId: 'p1', audioBy: 'AUTHOR' });
    expect(A.writeStoryPayee).toHaveBeenCalledWith(expect.objectContaining({ storyId: 's1', oldPayeeId: 'p0', payeeId: 'p1', audioBy: 'AUTHOR' }));
  });
  it('setStoryPayee: blank clears without needing a payee', async () => {
    A.payeeRow.mockResolvedValue(null);
    await call({ action: 'setStoryPayee', storyId: 's1', payeeId: '', audioBy: '' });
    expect(A.writeStoryPayee).toHaveBeenCalledWith(expect.objectContaining({ payeeId: null, audioBy: null }));
  });
  it('setStoryPayee: retries when the story changed meanwhile, then gives up', async () => {
    A.writeStoryPayee.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await call({ action: 'setStoryPayee', storyId: 's1', payeeId: 'p1', audioBy: '' });
    expect(A.writeStoryPayee).toHaveBeenCalledTimes(2);
    A.writeStoryPayee.mockReset(); A.writeStoryPayee.mockResolvedValue(false);
    await expect(call({ action: 'setStoryPayee', storyId: 's1', payeeId: 'p1', audioBy: '' })).rejects.toThrow('try again');
  });
  it('setStoryPayee: a missing story, and an unknown action', async () => {
    A.readStoryPayee.mockResolvedValue({ exists: false, payeeId: null });
    await expect(call({ action: 'setStoryPayee', storyId: 's1', payeeId: 'p1', audioBy: '' })).rejects.toThrow('story does not exist');
    await expect(call({ action: 'delete' })).rejects.toThrow('Unknown action');
  });
});

describe('creatorPortal', () => {
  const me = { sub: 'sub-1', groups: ['creator'] };
  it('shows nothing until two-step sign-in is on', async () => {
    M.requireMfa.mockRejectedValue(new Error('MFA_REQUIRED: Turn on two-step sign-in in the creator portal first.'));
    await expect(portalHandler({ identity: me })).rejects.toThrow('MFA_REQUIRED');
    expect(M.requireMfa).toHaveBeenCalledWith('sub-1');
    expect(P.payeeIdOfLogin).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    P.payeeIdOfLogin.mockResolvedValue('p1');
    P.readPayee.mockResolvedValue({ id: 'p1', name: 'Ann', agreementSignedAt: 'x', taxOnFile: true, payoutReady: true });
    P.approvedMonths.mockResolvedValue(new Set(['2026-11']));
    P.readStatements.mockResolvedValue([{ month: '2026-11', earnedCents: 500, payableCents: 500, carriedOutCents: 0, status: 'payable', storyIds: ['s1'] }, { month: '2026-12', earnedCents: 9, storyIds: ['s1'] }]);
    P.payeeStoryIds.mockResolvedValue(['s1']);
    P.readLines.mockResolvedValue([{ month: '2026-11', storyId: 's1', qualified: 2, amountCents: 500 }]);
    P.readTitles.mockResolvedValue({ titles: { s1: 'First' }, goLive: { s1: '2026-11-01T00:00:00.000Z' } });
    P.readCurrent.mockResolvedValue([{ storyId: 's1', qualified: 1, seconds: 400 }]);
    P.readPayouts.mockResolvedValue([]);
  });
  it('only people in the creator group, and only with a sign-in id', async () => {
    await expect(portalHandler({ identity: { sub: 'x', groups: ['admin'] } })).rejects.toThrow('Creators only');
    await expect(portalHandler({ identity: { groups: ['creator'] } })).rejects.toThrow('Creators only');
    await expect(portalHandler({})).rejects.toThrow('Creators only');
    expect(P.payeeIdOfLogin).not.toHaveBeenCalled();
  });
  it('a login that is not linked to a payee gets a clear message', async () => {
    P.payeeIdOfLogin.mockResolvedValue(null);
    await expect(portalHandler({ identity: me })).rejects.toThrow('not linked');
  });
  it('reads by the signed-in id, never by anything the request says', async () => {
    await portalHandler({ identity: me, arguments: { payeeId: 'someone-else' } });
    expect(P.payeeIdOfLogin).toHaveBeenCalledWith('sub-1');
    expect(P.readStatements).toHaveBeenCalledWith('p1');
    expect(P.payeeStoryIds).toHaveBeenCalledWith('p1');
  });
  it('returns approved months only, plus this month so far', async () => {
    const out = JSON.parse(await portalHandler({ identity: me }));
    expect(out.months.map((m: any) => m.month)).toEqual(['2026-11']);
    expect(out.months[0].stories[0]).toMatchObject({ title: 'First', amountCents: 500 });
    expect(out.summary.lifetimeEarnedCents).toBe(500);
    expect(out.current.stories[0]).toMatchObject({ title: 'First', qualifiedSoFar: 1, minutesSoFar: 6 });
  });
});
