const mockSend = jest.fn();
jest.mock('@aws-sdk/client-cognito-identity-provider', () => ({
  CognitoIdentityProviderClient: jest.fn(() => ({ send: (...args: unknown[]) => mockSend(...args) })),
  AdminGetUserCommand: jest.fn((input: unknown) => ({ input })),
}));
import { ADMIN_MFA_REQUIRED, forgetMfaCache, hasSecondFactor, MFA_REQUIRED, requireAdminMfa, requireMfa } from '../../amplify/functions/shared/mfa';

beforeEach(() => { mockSend.mockReset(); forgetMfaCache(); process.env.USER_POOL_ID = 'pool-1'; });

describe('hasSecondFactor', () => {
  it('is true when the authenticator app or emailed codes are on, and not for SMS or nothing', () => {
    expect(hasSecondFactor(['SOFTWARE_TOKEN_MFA'])).toBe(true);
    expect(hasSecondFactor(['EMAIL_OTP'])).toBe(true);
    expect(hasSecondFactor(['SMS_MFA', 'EMAIL_OTP'])).toBe(true);
    expect(hasSecondFactor(['SMS_MFA'])).toBe(false);
    expect(hasSecondFactor([])).toBe(false);
    expect(hasSecondFactor(undefined)).toBe(false);
    expect(hasSecondFactor('SOFTWARE_TOKEN_MFA')).toBe(false);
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
  it('lets a creator with emailed codes through', async () => {
    mockSend.mockResolvedValue({ UserMFASettingList: ['EMAIL_OTP'] });
    await expect(requireMfa('sub-5', 1)).resolves.toBeUndefined();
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

describe('requireAdminMfa', () => {
  it('lets an admin with two-step sign-in on through', async () => {
    mockSend.mockResolvedValue({ UserMFASettingList: ['EMAIL_OTP'] });
    await expect(requireAdminMfa('admin-1')).resolves.toBeUndefined();
  });
  it('turns an admin without it away, with a message about the admin site', async () => {
    mockSend.mockResolvedValue({ UserMFASettingList: [] });
    await expect(requireAdminMfa('admin-2')).rejects.toThrow(ADMIN_MFA_REQUIRED);
    expect(ADMIN_MFA_REQUIRED).not.toBe(MFA_REQUIRED);
  });
  it('turns away a request with no signed-in user', async () => {
    await expect(requireAdminMfa(undefined)).rejects.toThrow('Admins only');
    expect(mockSend).not.toHaveBeenCalled();
  });
});
