const mockSend = jest.fn();
jest.mock('@aws-sdk/client-cognito-identity-provider', () => ({
  CognitoIdentityProviderClient: jest.fn(() => ({ send: (...args: unknown[]) => mockSend(...args) })),
  AdminGetUserCommand: jest.fn((input: unknown) => ({ input })),
}));
import { forgetMfaCache, hasTotp, MFA_REQUIRED, requireMfa } from '../../amplify/functions/shared/mfa';

beforeEach(() => { mockSend.mockReset(); forgetMfaCache(); process.env.USER_POOL_ID = 'pool-1'; });

describe('hasTotp', () => {
  it('is true only when the authenticator app is on', () => {
    expect(hasTotp(['SOFTWARE_TOKEN_MFA'])).toBe(true);
    expect(hasTotp(['SMS_MFA'])).toBe(false);
    expect(hasTotp([])).toBe(false);
    expect(hasTotp(undefined)).toBe(false);
    expect(hasTotp('SOFTWARE_TOKEN_MFA')).toBe(false);
  });
});

describe('requireMfa', () => {
  it('lets a creator with the authenticator app on through, and remembers it for five minutes', async () => {
    mockSend.mockResolvedValue({ UserMFASettingList: ['SOFTWARE_TOKEN_MFA'] });
    await requireMfa('sub-1', 1000);
    await requireMfa('sub-1', 1000 + 299_000);
    expect(mockSend).toHaveBeenCalledTimes(1);
    await requireMfa('sub-1', 1000 + 301_000);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });
  it('refuses a creator without it, and checks again next time (a "no" is never remembered)', async () => {
    mockSend.mockResolvedValue({ UserMFASettingList: undefined });
    await expect(requireMfa('sub-2', 1000)).rejects.toThrow(MFA_REQUIRED);
    mockSend.mockResolvedValue({ UserMFASettingList: ['SOFTWARE_TOKEN_MFA'] });
    await expect(requireMfa('sub-2', 1001)).resolves.toBeUndefined();
  });
  it('asks Cognito about this sign-in id in this pool', async () => {
    mockSend.mockResolvedValue({ UserMFASettingList: ['SOFTWARE_TOKEN_MFA'] });
    await requireMfa('sub-3', 1);
    expect(mockSend).toHaveBeenCalledWith({ input: { UserPoolId: 'pool-1', Username: 'sub-3' } });
  });
  it('fails closed when sign-in is not configured or Cognito errors', async () => {
    delete process.env.USER_POOL_ID;
    await expect(requireMfa('sub-4', 1)).rejects.toThrow('not configured');
    process.env.USER_POOL_ID = 'pool-1';
    mockSend.mockRejectedValue(new Error('boom'));
    await expect(requireMfa('sub-4', 1)).rejects.toThrow('boom');
  });
});
