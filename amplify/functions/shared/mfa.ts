import { CognitoIdentityProviderClient, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';

// Creators must use two-step sign-in (an authenticator-app code or a code emailed to them) before any creator function answers. The portal makes them set it up;
// this is the server side of the same rule, so skipping the portal screen does not get around it (specs section 96).
// The pool's MFA mode is OPTIONAL (listeners are never asked), so "has it been set up" is read from the user's own settings.
export const MFA_REQUIRED = 'MFA_REQUIRED: Turn on two-step sign-in in the creator portal first.';
const SECOND_FACTORS = ['SOFTWARE_TOKEN_MFA', 'EMAIL_OTP'];
export const hasSecondFactor = (settings: unknown): boolean => Array.isArray(settings) && settings.some(x => SECOND_FACTORS.includes(x));

const cognito = new CognitoIdentityProviderClient({});
const OK_SECONDS = 300;
const verified = new Map<string, number>();            // sub -> expiry (ms); only a "yes" is remembered, so turning MFA on is seen at once

export async function requireMfa(sub: string, now: number = Date.now(), message: string = MFA_REQUIRED): Promise<void> {
  const until = verified.get(sub);
  if (until && until > now) return;
  const poolId = process.env.USER_POOL_ID;
  if (!poolId) throw new Error('Sign-in is not configured.');
  const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: sub }));
  if (!hasSecondFactor(user.UserMFASettingList)) throw new Error(message);
  verified.set(sub, now + OK_SECONDS * 1000);
}
export const forgetMfaCache = () => verified.clear();

// Admins hold the keys to every payee, payout and submission, so the admin functions ask for the same second step. The CMS makes an admin
// set it up on first sign-in (MfaGate); this is the server side of that rule, so a password alone is not enough to run them.
export const ADMIN_MFA_REQUIRED = 'MFA_REQUIRED: Turn on two-step sign-in in the admin site first.';
export async function requireAdminMfa(sub: string | undefined): Promise<void> {
  if (!sub) throw new Error('Admins only.');
  await requireMfa(sub, Date.now(), ADMIN_MFA_REQUIRED);
}
