import { defineAuth, secret } from '@aws-amplify/backend';
import { applePreSignUp } from '../functions/apple-auth/pre-signup/resource';
import { appleDefineChallenge } from '../functions/apple-auth/define-challenge/resource';
import { appleCreateChallenge } from '../functions/apple-auth/create-challenge/resource';
import { appleVerifyChallenge } from '../functions/apple-auth/verify-challenge/resource';

export const auth = defineAuth({
  loginWith: {
    email: {
      // The email a creator gets when Runts invites them to the creator portal from the CMS (see amplify/functions/creator-admin).
      // Only this invitation is changed; the app's own sign-up and verification emails keep their normal wording.
      userInvitation: {
        emailSubject: 'You are invited to the Runts creator portal',
        emailBody: (user, code) =>
          `Hello,\n\n` +
          `Runts has set up a creator account for you. The creator portal shows what your stories have earned from the Runts Creator Pool: ` +
          `your monthly statements, how each story did, and how many people are listening this month. It never shows who is listening.\n\n` +
          `Sign in at https://creators.runts.app\n` +
          `Username: ${user()}\n` +
          `Temporary password: ${code()}\n\n` +
          `The first time you sign in you will be asked to choose your own password.\n\n` +
          `If you were not expecting this, you can ignore this email.\n\n` +
          `The Runts team`,
      },
    },
    externalProviders: {
      google: {
        clientId: secret('GOOGLE_CLIENT_ID'),
        clientSecret: secret('GOOGLE_CLIENT_SECRET'),
        scopes: ['email', 'profile', 'openid'],
        attributeMapping: {
          email: 'email',
          emailVerified: 'email_verified',
        },
      },
      // One list for every environment's pool: each build (production, dev, staging) returns to its own app scheme.
      callbackUrls: ['runts://callback', 'runts-dev://callback', 'runts-staging://callback'],
      logoutUrls: ['runts://signout', 'runts-dev://signout', 'runts-staging://signout'],
    },
  },
  // Amplify refuses to enable email MFA unless a sender address is given here. The REAL email configuration (the runts.app domain identity in
  // SES, from "Runts <noreply@runts.app>") is set in backend.ts after this and replaces what this produces, so this only satisfies the check.
  senders: { email: { fromEmail: 'noreply@runts.app', fromName: 'Runts' } },
  // Cognito only allows email MFA when password recovery has a method other than email. Email stays first; phone is only a fallback for
  // someone with a verified phone number (nobody has one today), so listeners still recover by email exactly as before.
  accountRecovery: 'EMAIL_AND_PHONE_WITHOUT_MFA',
  // Two-step sign-in: an authenticator app OR a 6-digit code emailed through SES (no SMS: cost and SIM-swap risk). OPTIONAL at the pool level so
  // listeners are never asked; creators are made to turn one on by the portal and by the creator functions (amplify/functions/shared/mfa.ts).
  multifactor: { mode: 'OPTIONAL', totp: true, email: true },
  // Native Sign in with Apple on iOS (see amplify/functions/apple-auth). Email and Google sign-in are unaffected.
  triggers: {
    preSignUp: applePreSignUp,
    defineAuthChallenge: appleDefineChallenge,
    createAuthChallenge: appleCreateChallenge,
    verifyAuthChallengeResponse: appleVerifyChallenge,
  },
});
