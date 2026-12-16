// Which kind of code the sign-in is waiting for after the password (see services/auth.ts).
export type MfaPrompt = 'TOTP' | 'EMAIL' | 'SELECT' | null;

export function mfaPromptFor(step?: string): MfaPrompt {
  if (step === 'CONFIRM_SIGN_IN_WITH_TOTP_CODE') return 'TOTP';
  if (step === 'CONFIRM_SIGN_IN_WITH_EMAIL_CODE') return 'EMAIL';
  if (step === 'CONTINUE_SIGN_IN_WITH_MFA_SELECTION') return 'SELECT';
  return null;
}
