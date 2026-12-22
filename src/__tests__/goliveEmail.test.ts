jest.mock('../../amplify/functions/golive-email/store', () => ({
  readPayee: jest.fn(),
  claimEmail: jest.fn(),
  releaseEmail: jest.fn(),
  sendMail: jest.fn(),
}));

import { wentLive, pickRecipient, isValidEmail, buildEmail, storyUrl, modeFrom, redirectFrom, PORTAL_URL } from '../../amplify/functions/golive-email/core';
import { handler } from '../../amplify/functions/golive-email/handler';
import * as store from '../../amplify/functions/golive-email/store';

const m = store as unknown as Record<'readPayee' | 'claimEmail' | 'releaseEmail' | 'sendMail', jest.Mock>;

describe('wentLive', () => {
  it('is true when live flips to true, or a story is created live', () => {
    expect(wentLive('MODIFY', { live: 'false' }, { live: 'true' })).toBe(true);
    expect(wentLive('MODIFY', { }, { live: 'true' })).toBe(true);
    expect(wentLive('INSERT', null, { live: 'true' })).toBe(true);
  });
  it('is false for an edit of a live story, a draft, a removal or a story taken down', () => {
    expect(wentLive('MODIFY', { live: 'true' }, { live: 'true' })).toBe(false);
    expect(wentLive('MODIFY', { live: 'false' }, { live: 'false' })).toBe(false);
    expect(wentLive('INSERT', null, { live: 'false' })).toBe(false);
    expect(wentLive('REMOVE', { live: 'true' }, null)).toBe(false);
    expect(wentLive('MODIFY', { live: 'true' }, { live: 'false' })).toBe(false);
  });
});

describe('recipient', () => {
  it('prefers the contact email, then the login email, and ignores bad ones', () => {
    expect(pickRecipient({ email: 'a@x.com', loginEmail: 'b@x.com' })).toBe('a@x.com');
    expect(pickRecipient({ email: '', loginEmail: 'b@x.com' })).toBe('b@x.com');
    expect(pickRecipient({ email: 'nope', loginEmail: ' c@x.com ' })).toBe('c@x.com');
    expect(pickRecipient({ email: 'nope' })).toBeNull();
    expect(pickRecipient(null)).toBeNull();
  });
  it('validates plainly', () => {
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidEmail('a b@c.co')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail(undefined)).toBe(false);
  });
});

describe('buildEmail', () => {
  it('names the story, links to it and to the portal, and says nothing about money', () => {
    const e = buildEmail({ title: 'The Speckled Band', payeeName: 'Pat Author', storyId: 'abc-123' });
    expect(e.subject).toBe('"The Speckled Band" is now live on Runts');
    expect(e.text).toContain('Hello Pat Author,');
    expect(e.text).toContain('https://runts.app/story/abc-123');
    expect(e.text).toContain(PORTAL_URL);
    expect(e.html).toContain('href="https://runts.app/story/abc-123"');
    expect(`${e.subject} ${e.text} ${e.html}`).not.toMatch(/\$|earn|paid|payment|royalt/i);
  });
  it('escapes markup and keeps the subject on one line', () => {
    const e = buildEmail({ title: 'A <b>bold</b>\n"quoted" & more', payeeName: '<script>', storyId: 'x' });
    expect(e.html).not.toContain('<b>');
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('&lt;b&gt;');
    expect(e.subject).not.toMatch(/[\r\n]/);
  });
  it('has sensible fallbacks and encodes odd ids', () => {
    const e = buildEmail({ storyId: 'a b/c' });
    expect(e.text).toContain('Hello,');
    expect(e.subject).toBe('"Your story" is now live on Runts');
    expect(storyUrl('a b/c')).toBe('https://runts.app/story/a%20b%2Fc');
  });
});

describe('mode', () => {
  it('only sends when switched on', () => {
    expect(modeFrom({ GOLIVE_EMAIL_MODE: 'send' })).toBe('send');
    expect(modeFrom({})).toBe('log');
    expect(modeFrom({ GOLIVE_EMAIL_MODE: 'SEND' })).toBe('log');
    expect(redirectFrom({ GOLIVE_EMAIL_REDIRECT_TO: 'me@x.com' })).toBe('me@x.com');
    expect(redirectFrom({ GOLIVE_EMAIL_REDIRECT_TO: 'bad' })).toBeNull();
  });
});

// A stream record the way DynamoDB delivers it.
const S = (v: string) => ({ S: v });
const rec = (eventName: string, oldI: Record<string, any> | null, newI: Record<string, any> | null) =>
  ({ eventName, dynamodb: { ...(oldI ? { OldImage: oldI } : {}), ...(newI ? { NewImage: newI } : {}) } });
const liveStory = (extra: Record<string, any> = {}) => ({ id: S('s1'), title: S('My Story'), live: S('true'), poolPayeeId: S('p1'), ...extra });
const draftStory = () => ({ id: S('s1'), title: S('My Story'), live: S('false'), poolPayeeId: S('p1') });
const run = (...records: any[]) => handler({ Records: records } as any);

describe('handler', () => {
  const env = { ...process.env };
  beforeEach(() => {
    jest.resetAllMocks();
    process.env = { ...env };
    process.env.GOLIVE_EMAIL_MODE = 'send';
    delete process.env.GOLIVE_EMAIL_REDIRECT_TO;
    m.readPayee.mockResolvedValue({ name: 'Pat', email: 'pat@x.com' });
    m.claimEmail.mockResolvedValue(true);
    m.sendMail.mockResolvedValue(undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => { process.env = env; });

  it('sends one email when a story with a payee goes live', async () => {
    const r = await run(rec('MODIFY', draftStory(), liveStory()));
    expect(r).toEqual({ sent: 1, skipped: 0 });
    expect(m.claimEmail).toHaveBeenCalledWith('s1', expect.any(String));
    expect(m.sendMail).toHaveBeenCalledTimes(1);
    expect(m.sendMail.mock.calls[0][0]).toBe('pat@x.com');
    expect(m.sendMail.mock.calls[0][1].subject).toBe('"My Story" is now live on Runts');
  });
  it('sends nothing for edits of a live story, drafts or a story with no payee', async () => {
    await run(rec('MODIFY', liveStory(), liveStory()), rec('MODIFY', draftStory(), draftStory()));
    const noPayee = { id: S('s2'), title: S('Classic'), live: S('true') };
    await run(rec('MODIFY', { ...noPayee, live: S('false') }, noPayee));
    expect(m.sendMail).not.toHaveBeenCalled();
    expect(m.readPayee).not.toHaveBeenCalled();
  });
  it('sends once only: a story already marked is skipped, and a lost race is skipped', async () => {
    await run(rec('MODIFY', draftStory(), liveStory({ goLiveEmailAt: S('2026-12-21T00:00:00Z') })));
    expect(m.sendMail).not.toHaveBeenCalled();
    m.claimEmail.mockResolvedValue(false);
    const r = await run(rec('MODIFY', draftStory(), liveStory()));
    expect(r).toEqual({ sent: 0, skipped: 1 });
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('skips quietly when the payee has no usable email, without marking the story', async () => {
    m.readPayee.mockResolvedValue({ name: 'Pat', email: 'nope' });
    const r = await run(rec('MODIFY', draftStory(), liveStory()));
    expect(r).toEqual({ sent: 0, skipped: 1 });
    expect(m.claimEmail).not.toHaveBeenCalled();
    m.readPayee.mockResolvedValue(null);
    expect(await run(rec('MODIFY', draftStory(), liveStory()))).toEqual({ sent: 0, skipped: 1 });
  });
  it('if sending fails, the mark is taken off and the error is raised so it is retried', async () => {
    m.sendMail.mockRejectedValue(new Error('ses down'));
    m.releaseEmail.mockResolvedValue(undefined);
    await expect(run(rec('MODIFY', draftStory(), liveStory()))).rejects.toThrow('ses down');
    expect(m.releaseEmail).toHaveBeenCalledWith('s1');
  });
  it('only logs when not switched on, and does not mark the story', async () => {
    delete process.env.GOLIVE_EMAIL_MODE;
    const r = await run(rec('MODIFY', draftStory(), liveStory()));
    expect(r).toEqual({ sent: 0, skipped: 1 });
    expect(m.claimEmail).not.toHaveBeenCalled();
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  it('the test redirect sends to one address and shows the real one in the subject', async () => {
    process.env.GOLIVE_EMAIL_REDIRECT_TO = 'owner@x.com';
    await run(rec('MODIFY', draftStory(), liveStory()));
    expect(m.sendMail.mock.calls[0][0]).toBe('owner@x.com');
    expect(m.sendMail.mock.calls[0][1].subject).toBe('[TEST for pat@x.com] "My Story" is now live on Runts');
  });
  it('handles several stories in one batch, one email each', async () => {
    const two = { id: S('s2'), title: S('Two'), live: S('true'), poolPayeeId: S('p2') };
    const r = await run(rec('MODIFY', draftStory(), liveStory()), rec('INSERT', null, two));
    expect(r).toEqual({ sent: 2, skipped: 0 });
    expect(m.sendMail).toHaveBeenCalledTimes(2);
  });
});
