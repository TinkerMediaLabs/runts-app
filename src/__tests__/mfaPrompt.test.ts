import { mfaPromptFor } from '../lib/mfaPrompt';

describe('mfaPromptFor', () => {
  it('maps the Cognito sign-in steps to a prompt', () => {
    expect(mfaPromptFor('CONFIRM_SIGN_IN_WITH_TOTP_CODE')).toBe('TOTP');
    expect(mfaPromptFor('CONFIRM_SIGN_IN_WITH_EMAIL_CODE')).toBe('EMAIL');
    expect(mfaPromptFor('CONTINUE_SIGN_IN_WITH_MFA_SELECTION')).toBe('SELECT');
  });
  it('returns null for anything else', () => {
    expect(mfaPromptFor('DONE')).toBeNull();
    expect(mfaPromptFor(undefined)).toBeNull();
  });
});
