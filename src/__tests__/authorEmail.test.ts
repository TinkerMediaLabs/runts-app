jest.mock('../../amplify/functions/author-email/store', () => ({
  acceptedPayees: jest.fn(), claim: jest.fn(), readPayee: jest.fn(), readStory: jest.fn(), readSubmission: jest.fn(),
  reminderState: jest.fn(), sendMail: jest.fn(), statementPayees: jest.fn(), unclaim: jest.fn(),
}));

import {
  receivedEmail, changesEmail, acceptedEmail, declinedEmail, goLiveNoticeEmail, statementEmail, paymentEmail, actionNeededEmail,
  kindForEvent, missingGates, shouldRemind, monthName, dollars, centralWhen, compose,
} from '../../amplify/functions/author-email/core';
import { handler } from '../../amplify/functions/author-email/handler';
import * as store from '../../amplify/functions/author-email/store';

const m = store as unknown as Record<string, jest.Mock>;
const ev = (table: string, eventName: string, img: any, oldImg?: any) => ({
  eventSourceARN: `arn:aws:dynamodb:us-east-2:1:table/${table}/stream/x`, eventName,
  dynamodb: { NewImage: toImg(img), ...(oldImg ? { OldImage: toImg(oldImg) } : {}) },
});
const toImg = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { N: String(v) } : { S: String(v) }]));

beforeEach(() => {
  ['acceptedPayees','claim','readPayee','readStory','readSubmission','reminderState','sendMail','statementPayees','unclaim'].forEach(k => m[k].mockReset());
  process.env.SUBMISSION_EVENT_TABLE_NAME = 'SubEv'; process.env.RELEASE_TABLE_NAME = 'Rel'; process.env.RUN_TABLE_NAME = 'Run'; process.env.PAYOUT_TABLE_NAME = 'Pay';
  process.env.AUTHOR_EMAIL_MODE = 'send'; delete process.env.AUTHOR_EMAIL_REDIRECT_TO;
  m.readPayee.mockResolvedValue({ id: 'p1', name: 'Ann', email: 'ann@example.com' });
  m.claim.mockResolvedValue(true); m.sendMail.mockResolvedValue(undefined);
});

describe('wording', () => {
  test('no earnings promises and no amounts, except the payment email', () => {
    const all = [receivedEmail({ title: 'T' }), changesEmail({ title: 'T', note: 'n' }), acceptedEmail({ title: 'T' }), declinedEmail({ title: 'T' }),
      goLiveNoticeEmail({ title: 'T', storyId: 's1', goLiveAt: '2026-12-21T01:00:00.000Z' }), statementEmail({ month: '2026-11' }), actionNeededEmail({ missing: ['tax'] })];
    for (const e of all) expect(e.text + e.html).not.toMatch(/\$\d/);
    expect(paymentEmail({ month: '2026-11', amountCents: 123456, method: 'paypal', paidOn: '2026-12-05' }).text).toContain('$1,234.56');
  });
  test('escapes html and keeps notes', () => {
    const e = changesEmail({ name: 'A<b>', title: 'x"y', note: 'Fix <script>' });
    expect(e.html).not.toContain('<script>'); expect(e.html).not.toContain('<b>'); expect(e.text).toContain('Fix <script>');
  });
  test('go-live notice shows Central time', () => {
    expect(centralWhen('2026-12-21T01:00:00.000Z')).toBe('Sunday, December 20, 2026 at 7:00 PM Central Time');
    expect(goLiveNoticeEmail({ title: 'T', storyId: 's 1', goLiveAt: '2026-12-21T01:00:00.000Z' }).text).toContain('https://runts.app/story/s%201');
  });
  test('helpers', () => {
    expect(monthName('2026-11')).toBe('November 2026'); expect(monthName('x')).toBe('x');
    expect(dollars(5)).toBe('$0.05'); expect(dollars(250000)).toBe('$2,500.00');
    expect(compose('s', undefined, ['https://a.b/c']).html).toContain('<a href="https://a.b/c">');
    expect(actionNeededEmail({ missing: ['license', 'tax', 'payout'] }).text).toContain('your signed license, your tax form and your payout details');
  });
});

describe('rules', () => {
  test('which submission events send', () => {
    expect(kindForEvent('submitted')).toBe('received'); expect(kindForEvent('resubmitted')).toBe('received');
    expect(kindForEvent('changes_requested')).toBe('changes'); expect(kindForEvent('accepted')).toBe('accepted'); expect(kindForEvent('declined')).toBe('declined');
    for (const k of ['review_started', 'withdrawn', 'in_production', undefined]) expect(kindForEvent(k)).toBeNull();
  });
  test('gates', () => {
    expect(missingGates({})).toEqual(['license', 'tax', 'payout']);
    expect(missingGates({ agreementSignedAt: 'x', taxOnFile: true, payoutReady: true })).toEqual([]);
  });
  test('reminder timing: first after 14 days, then every 14, at most 3', () => {
    const now = new Date('2027-01-31T00:00:00Z');
    expect(shouldRemind({ now, since: '2027-01-10T00:00:00Z', sent: 0, lastAt: null, missing: 1 })).toBe(true);
    expect(shouldRemind({ now, since: '2027-01-20T00:00:00Z', sent: 0, lastAt: null, missing: 1 })).toBe(false);
    expect(shouldRemind({ now, since: '2027-01-01T00:00:00Z', sent: 1, lastAt: '2027-01-20T00:00:00Z', missing: 1 })).toBe(false);
    expect(shouldRemind({ now, since: '2027-01-01T00:00:00Z', sent: 1, lastAt: '2027-01-10T00:00:00Z', missing: 1 })).toBe(true);
    expect(shouldRemind({ now, since: '2027-01-01T00:00:00Z', sent: 3, lastAt: '2027-01-01T00:00:00Z', missing: 1 })).toBe(false);
    expect(shouldRemind({ now, since: '2027-01-01T00:00:00Z', sent: 0, lastAt: null, missing: 0 })).toBe(false);
  });
});

describe('handler', () => {
  test('submission accepted sends once with the title', async () => {
    m.readSubmission.mockResolvedValue({ payeeId: 'p1', title: 'Moon' });
    const r = await handler({ Records: [ev('SubEv', 'INSERT', { id: 'e1', submissionId: 's1', kind: 'accepted' })] });
    expect(r).toEqual({ sent: 1, skipped: 0 });
    expect(m.claim).toHaveBeenCalledWith('sub#e1', 'accepted', 'p1', expect.any(String));
    expect(m.sendMail.mock.calls[0][0]).toBe('ann@example.com');
    expect(m.sendMail.mock.calls[0][1].subject).toContain('Moon');
  });
  test('already claimed: nothing sent', async () => {
    m.readSubmission.mockResolvedValue({ payeeId: 'p1', title: 'Moon' }); m.claim.mockResolvedValue(false);
    expect(await handler({ Records: [ev('SubEv', 'INSERT', { id: 'e1', submissionId: 's1', kind: 'declined' })] })).toEqual({ sent: 0, skipped: 1 });
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  test('review started sends nothing; log mode sends nothing; failed send is unclaimed and rethrown', async () => {
    m.readSubmission.mockResolvedValue({ payeeId: 'p1', title: 'Moon' });
    await handler({ Records: [ev('SubEv', 'INSERT', { id: 'e1', submissionId: 's1', kind: 'review_started' })] });
    expect(m.sendMail).not.toHaveBeenCalled();
    process.env.AUTHOR_EMAIL_MODE = 'log';
    await handler({ Records: [ev('SubEv', 'INSERT', { id: 'e2', submissionId: 's1', kind: 'accepted' })] });
    expect(m.sendMail).not.toHaveBeenCalled(); expect(m.claim).not.toHaveBeenCalled();
    process.env.AUTHOR_EMAIL_MODE = 'send'; m.sendMail.mockRejectedValue(new Error('ses down')); m.unclaim.mockResolvedValue(undefined);
    await expect(handler({ Records: [ev('SubEv', 'INSERT', { id: 'e3', submissionId: 's1', kind: 'accepted' })] })).rejects.toThrow('ses down');
    expect(m.unclaim).toHaveBeenCalledWith('sub#e3');
  });
  test('redirect sends to the test address with the real one in the subject', async () => {
    process.env.AUTHOR_EMAIL_REDIRECT_TO = 'me@example.com'; m.readSubmission.mockResolvedValue({ payeeId: 'p1', title: 'Moon' });
    await handler({ Records: [ev('SubEv', 'INSERT', { id: 'e1', submissionId: 's1', kind: 'accepted' })] });
    expect(m.sendMail.mock.calls[0][0]).toBe('me@example.com'); expect(m.sendMail.mock.calls[0][1].subject).toContain('[TEST for ann@example.com]');
  });
  test('go-live notice only for a future pending date with a payee', async () => {
    m.readStory.mockResolvedValue({ title: 'Moon', poolPayeeId: 'p1' });
    const future = new Date(Date.now() + 5 * 86400000).toISOString();
    await handler({ Records: [ev('Rel', 'INSERT', { storyId: 's1', status: 'PENDING', goLiveAt: future })] });
    expect(m.claim).toHaveBeenCalledWith(`release#s1#${future}`, 'golive-notice', 'p1', expect.any(String));
    m.claim.mockClear();
    await handler({ Records: [ev('Rel', 'MODIFY', { storyId: 's1', status: 'DONE', goLiveAt: future }, { storyId: 's1', status: 'PENDING', goLiveAt: future })] });
    await handler({ Records: [ev('Rel', 'MODIFY', { storyId: 's1', status: 'PENDING', goLiveAt: future }, { storyId: 's1', status: 'PENDING', goLiveAt: future })] });
    await handler({ Records: [ev('Rel', 'INSERT', { storyId: 's1', status: 'PENDING', goLiveAt: '2020-01-01T00:00:00Z' })] });
    expect(m.claim).not.toHaveBeenCalled();
    m.readStory.mockResolvedValue({ title: 'x' });
    await handler({ Records: [ev('Rel', 'INSERT', { storyId: 's2', status: 'PENDING', goLiveAt: future })] });
    expect(m.claim).not.toHaveBeenCalled();
  });
  test('approved month emails every statement payee, once per payee', async () => {
    m.statementPayees.mockResolvedValue(['p1', 'p2']);
    await handler({ Records: [ev('Run', 'MODIFY', { month: '2026-11', status: 'approved' }, { month: '2026-11', status: 'draft' })] });
    expect(m.claim.mock.calls.map(c => c[0])).toEqual(['statement#2026-11#p1', 'statement#2026-11#p2']);
    m.claim.mockClear();
    await handler({ Records: [ev('Run', 'MODIFY', { month: '2026-11', status: 'approved' }, { month: '2026-11', status: 'approved' })] });
    expect(m.claim).not.toHaveBeenCalled();
  });
  test('payout sends the amount; voided or zero payouts send nothing', async () => {
    await handler({ Records: [ev('Pay', 'INSERT', { id: '2026-11#p1', payeeId: 'p1', month: '2026-11', amountCents: 5000, method: 'wise', paidOn: '2026-12-05' })] });
    expect(m.sendMail.mock.calls[0][1].text).toContain('$50.00');
    m.sendMail.mockClear();
    await handler({ Records: [ev('Pay', 'INSERT', { id: 'a', payeeId: 'p1', amountCents: 5000, voidedAt: 'x' }), ev('Pay', 'INSERT', { id: 'b', payeeId: 'p1', amountCents: 0 })] });
    expect(m.sendMail).not.toHaveBeenCalled();
  });
  test('daily reminder: accepted payee missing gates, once per due step', async () => {
    m.acceptedPayees.mockResolvedValue(new Map([['p1', '2026-01-01T00:00:00Z']]));
    m.readPayee.mockResolvedValue({ id: 'p1', name: 'Ann', email: 'ann@example.com', taxOnFile: true });
    m.reminderState.mockResolvedValue({ sent: 0, lastAt: null });
    const r = await handler({});
    expect(r.sent).toBe(1); expect(m.claim.mock.calls[0][0]).toBe('action#p1#1');
    expect(m.sendMail.mock.calls[0][1].text).toContain('your signed license and your payout details');
    m.readPayee.mockResolvedValue({ id: 'p1', email: 'ann@example.com', agreementSignedAt: 'x', taxOnFile: true, payoutReady: true });
    m.sendMail.mockClear(); expect((await handler({})).sent).toBe(0);
  });
});
