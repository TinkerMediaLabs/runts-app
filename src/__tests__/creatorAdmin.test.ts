import { cleanEmail, payeeStoryChanges, planInvite, planStoryPayeeInput, type InviteContext } from '../../amplify/functions/creator-admin/core';

describe('cleanEmail', () => {
  it('lowercases and trims', () => expect(cleanEmail('  Ann@Example.COM ')).toBe('ann@example.com'));
  it('refuses anything that is not a plain address', () => {
    for (const bad of ['', 'ann', 'ann@', '@x.com', 'a b@x.com', 'ann@x', 'a"b@x.com', 'a\\b@x.com', 'a@b@x.com', null, undefined, 5, 'a@' + 'x'.repeat(300) + '.com']) {
      expect(cleanEmail(bad as any)).toBeNull();
    }
  });
});

describe('planStoryPayeeInput', () => {
  it('accepts a payee and who made the audio', () => {
    expect(planStoryPayeeInput({ storyId: 's1', payeeId: 'p1', audioBy: 'AUTHOR' })).toEqual({ ok: true, storyId: 's1', payeeId: 'p1', audioBy: 'AUTHOR' });
  });
  it('blank clears the payee and the audio (Runts keeps the share)', () => {
    expect(planStoryPayeeInput({ storyId: 's1', payeeId: '', audioBy: '' })).toEqual({ ok: true, storyId: 's1', payeeId: null, audioBy: null });
    expect(planStoryPayeeInput({ storyId: 's1', payeeId: null, audioBy: undefined })).toEqual({ ok: true, storyId: 's1', payeeId: null, audioBy: null });
  });
  it('refuses bad ids and unknown audio values', () => {
    expect(planStoryPayeeInput({ storyId: '', payeeId: 'p', audioBy: '' }).ok).toBe(false);
    expect(planStoryPayeeInput({ storyId: 'a b', payeeId: 'p', audioBy: '' }).ok).toBe(false);
    expect(planStoryPayeeInput({ storyId: 's', payeeId: 'p#x', audioBy: '' }).ok).toBe(false);
    expect(planStoryPayeeInput({ storyId: 's', payeeId: 'p', audioBy: 'author' }).ok).toBe(false);
    expect(planStoryPayeeInput({ storyId: 5, payeeId: 'p', audioBy: '' }).ok).toBe(false);
  });
});

describe('payeeStoryChanges', () => {
  it('adds the first payee', () => expect(payeeStoryChanges(null, 'p1', 's1')).toEqual({ remove: null, add: 'p1#s1' }));
  it('moves a story between payees', () => expect(payeeStoryChanges('p1', 'p2', 's1')).toEqual({ remove: 'p1#s1', add: 'p2#s1' }));
  it('clears a payee', () => expect(payeeStoryChanges('p1', null, 's1')).toEqual({ remove: 'p1#s1', add: null }));
  it('the same payee again only rewrites its entry (repairs a missing one), removing nothing', () => expect(payeeStoryChanges('p1', 'p1', 's1')).toEqual({ remove: null, add: 'p1#s1' }));
  it('nothing to do when there is no payee before or after', () => expect(payeeStoryChanges(null, null, 's1')).toEqual({ remove: null, add: null }));
});

describe('planInvite', () => {
  const ctx = (over: Partial<InviteContext> = {}): InviteContext => ({ payeeExists: true, payeeLinkedTo: null, emailLinkedToOtherPayee: false, users: [], ...over });
  const user = (over: any = {}) => ({ username: 'u-1', sub: 'sub-1', status: 'CONFIRMED', emailVerified: true, ...over });

  it('creates a login for a new email', () => expect(planInvite('Ann@x.com', ctx())).toEqual({ ok: true, action: 'create' }));
  it('links an existing email and password account instead of creating a second one', () => {
    expect(planInvite('ann@x.com', ctx({ users: [user()] }))).toEqual({ ok: true, action: 'link', sub: 'sub-1', username: 'u-1' });
  });
  it('links an account made by Sign in with Apple like any email account (it is a normal confirmed user with a verified email)', () => {
    // The app creates Apple users through sign-up with autoConfirm and autoVerifyEmail (functions/apple-auth/pre-signup), so they look like
    // this. They have no password they know: the CMS tells the admin to have them use "Forgot your password?" on the portal once.
    const apple = user({ username: '01eb6550-c0f1-7011-1a64-19b26a414877', sub: '01eb6550-c0f1-7011-1a64-19b26a414877' });
    expect(planInvite('ann@x.com', ctx({ users: [apple] }))).toEqual({ ok: true, action: 'link', sub: apple.sub, username: apple.username });
  });
  it('does not link an account whose email was never confirmed', () => {
    const out = planInvite('ann@x.com', ctx({ users: [user({ status: 'UNCONFIRMED', emailVerified: false })] }));
    expect(out.ok).toBe(false);
    expect((out as any).error).toMatch(/not confirmed/);
  });
  it('refuses an email that only signs in with Google', () => {
    const out = planInvite('ann@x.com', ctx({ users: [user({ username: 'Google_123' })] }));
    expect(out.ok).toBe(false);
    expect((out as any).error).toMatch(/Google/);
  });
  it('prefers the email account when both an email and a Google account exist', () => {
    expect(planInvite('ann@x.com', ctx({ users: [user({ username: 'Google_9', sub: 'g' }), user()] }))).toMatchObject({ ok: true, action: 'link', sub: 'sub-1' });
  });
  it('refuses an unconfirmed account with that email', () => {
    expect(planInvite('ann@x.com', ctx({ users: [user({ status: 'UNCONFIRMED', emailVerified: false })] })).ok).toBe(false);
  });
  it('refuses when two email accounts share the address', () => {
    expect(planInvite('ann@x.com', ctx({ users: [user(), user({ username: 'u-2', sub: 'sub-2' })] })).ok).toBe(false);
  });
  it('refuses a missing payee, a bad email, and an email that belongs to another payee', () => {
    expect(planInvite('ann@x.com', ctx({ payeeExists: false })).ok).toBe(false);
    expect(planInvite('nope', ctx()).ok).toBe(false);
    expect(planInvite('ann@x.com', ctx({ emailLinkedToOtherPayee: true })).ok).toBe(false);
  });
  it('a payee that already has a login: different email refused, same email resends only if the password was never set', () => {
    const linked = { sub: 'sub-1', email: 'ann@x.com' };
    expect(planInvite('other@x.com', ctx({ payeeLinkedTo: linked })).ok).toBe(false);
    expect(planInvite('ann@x.com', ctx({ payeeLinkedTo: linked, users: [user({ status: 'FORCE_CHANGE_PASSWORD' })] }))).toEqual({ ok: true, action: 'resend', username: 'u-1', sub: 'sub-1' });
    expect(planInvite('ann@x.com', ctx({ payeeLinkedTo: linked, users: [user()] })).ok).toBe(false);
  });
});
