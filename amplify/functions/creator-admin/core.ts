// Admin actions for the creator portal (specs section 88). Pure rules, no storage, so they can be tested.
//   inviteCreator: give a payee a portal login (a Cognito user in the "creator" group) and link it to the payee.
//   setStoryPayee: say who is paid for a story. One transaction keeps Story.poolPayeeId and the payee's story list (PayeeStory) together.

export const AUDIO_BY = ['AUTHOR', 'RUNTS'] as const;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL = /^[^\s@"\\]{1,64}@[^\s@"\\]{1,255}\.[^\s@"\\]{2,}$/;     // no quotes or backslashes (the email is used in a Cognito filter)

export const cleanEmail = (v: unknown): string | null => {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 254 && EMAIL.test(e) ? e : null;
};
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

// ── setStoryPayee ──
export type StoryPayeeInput = { storyId: unknown; payeeId: unknown; audioBy: unknown };
export type StoryPayeePlan =
  | { ok: false; error: string }
  | { ok: true; storyId: string; payeeId: string | null; audioBy: string | null };

// payeeId '' or null clears the payee (Runts keeps the share). audioBy '' or null clears it.
export function planStoryPayeeInput(input: StoryPayeeInput): StoryPayeePlan {
  if (!isId(input.storyId)) return { ok: false, error: 'Not a valid story.' };
  const payee = input.payeeId == null || input.payeeId === '' ? null : input.payeeId;
  if (payee !== null && !isId(payee)) return { ok: false, error: 'Not a valid payee.' };
  const audio = input.audioBy == null || input.audioBy === '' ? null : input.audioBy;
  if (audio !== null && !(AUDIO_BY as readonly string[]).includes(audio as string)) return { ok: false, error: 'Audio made by must be AUTHOR or RUNTS.' };
  return { ok: true, storyId: input.storyId, payeeId: payee, audioBy: audio as string | null };
}

export const payeeStoryId = (payeeId: string, storyId: string) => `${payeeId}#${storyId}`;

// Which PayeeStory rows to remove and add when a story moves from one payee to another. The new payee's row is always (re)written,
// even when the payee did not change: saving again repairs a list entry that is missing (for example a story marked before the list existed).
export function payeeStoryChanges(oldPayeeId: string | null, newPayeeId: string | null, storyId: string): { remove: string | null; add: string | null } {
  return {
    remove: oldPayeeId && oldPayeeId !== newPayeeId ? payeeStoryId(oldPayeeId, storyId) : null,
    add: newPayeeId ? payeeStoryId(newPayeeId, storyId) : null,
  };
}

// ── inviteCreator ──
export type PoolUser = { username: string; sub: string; status: string; emailVerified: boolean };
export type InviteContext = {
  payeeExists: boolean;
  payeeLinkedTo: { sub: string; email: string } | null;      // the payee already has a portal login
  emailLinkedToOtherPayee: boolean;                          // that login belongs to a different payee
  users: PoolUser[];                                         // accounts in the pool with this email
};
export type InvitePlan =
  | { ok: false; error: string }
  | { ok: true; action: 'create' }
  | { ok: true; action: 'link'; sub: string; username: string }
  | { ok: true; action: 'resend'; username: string; sub: string };

const GOOGLE_PREFIX = 'Google_';

export function planInvite(emailRaw: unknown, ctx: InviteContext): InvitePlan {
  const email = cleanEmail(emailRaw);
  if (!email) return { ok: false, error: 'Enter a valid email address.' };
  if (!ctx.payeeExists) return { ok: false, error: 'That payee does not exist.' };
  if (ctx.emailLinkedToOtherPayee) return { ok: false, error: 'That email already belongs to another payee.' };

  if (ctx.payeeLinkedTo) {
    if (ctx.payeeLinkedTo.email !== email) return { ok: false, error: `This payee already has a portal login (${ctx.payeeLinkedTo.email}).` };
    const same = ctx.users.find(u => u.sub === ctx.payeeLinkedTo!.sub);
    // Only an account that has not set its password yet can be sent the invitation again.
    if (same && same.status === 'FORCE_CHANGE_PASSWORD') return { ok: true, action: 'resend', username: same.username, sub: same.sub };
    return { ok: false, error: 'This payee already has a portal login. They can sign in, or use "Forgot password" on the portal.' };
  }

  const google = ctx.users.find(u => u.username.startsWith(GOOGLE_PREFIX));
  const native = ctx.users.filter(u => !u.username.startsWith(GOOGLE_PREFIX));
  if (native.length > 1) return { ok: false, error: 'More than one account uses this email; resolve that in Cognito first.' };
  if (native.length === 1) {
    const u = native[0];
    if (!u.emailVerified && u.status !== 'CONFIRMED') return { ok: false, error: 'An account with this email exists but is not confirmed yet.' };
    return { ok: true, action: 'link', sub: u.sub, username: u.username };
  }
  if (google) return { ok: false, error: 'This email signs in with Google in the Runts app, and the portal uses email and password. Invite a different email address.' };
  return { ok: true, action: 'create' };
}
