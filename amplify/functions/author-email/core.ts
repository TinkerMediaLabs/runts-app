// Author emails: pure rules and wording (no AWS here, so they can be tested). See specs section 102s and "Author Emails.odt".
// Only the payment email names an amount. Nothing here promises earnings.
import { pickRecipient, isValidEmail, PORTAL_URL, storyUrl } from '../golive-email/core';

export { pickRecipient, isValidEmail, PORTAL_URL, storyUrl };
export { FROM_ADDRESS, modeFrom, redirectFrom } from '../golive-email/core';

export type Mail = { subject: string; text: string; html: string };
export type Kind = 'received' | 'changes' | 'accepted' | 'declined' | 'golive-notice' | 'statement' | 'payment' | 'action-needed';

const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SIGN = 'The Runts team';

/** Builds a mail from plain paragraphs. A paragraph that is only a URL becomes a link. Paragraph text is escaped. */
export function compose(subject: string, name: string | undefined, paragraphs: string[]): Mail {
  const hello = name && oneLine(name) ? `Hello ${oneLine(name)},` : 'Hello,';
  const body = [hello, ...paragraphs, SIGN];
  const text = body.join('\n\n');
  const html = body.map(p => {
    const t = esc(p).replace(/\n/g, '<br>');
    return `<p>${/^https?:\/\/\S+$/.test(p) ? `<a href="${esc(p)}">${esc(p)}</a>` : t}</p>`;
  }).join('');
  return { subject: oneLine(subject).slice(0, 200), text, html };
}

const q = (title?: string) => `\u201c${oneLine(title || 'your story')}\u201d`;
const cleanNote = (n?: string | null) => (n && n.trim() ? n.trim().slice(0, 2000) : '');

export function receivedEmail(a: { name?: string; title?: string }): Mail {
  return compose(`We received ${q(a.title)}`, a.name, [
    `We received ${q(a.title)}. We review every story for quality and fit, and we will write to you here and in the creators portal when there is news.`,
    `You can see its status at any time here:`, PORTAL_URL,
  ]);
}

export function changesEmail(a: { name?: string; title?: string; note?: string | null }): Mail {
  const note = cleanNote(a.note);
  return compose(`${q(a.title)}: changes requested`, a.name, [
    `We have read ${q(a.title)} and would like a few changes before we can go further.`,
    ...(note ? [note] : []),
    `When you are ready, open the story in the creators portal, make the changes and submit it again:`, PORTAL_URL,
  ]);
}

export function acceptedEmail(a: { name?: string; title?: string }): Mail {
  return compose(`${q(a.title)} is accepted`, a.name, [
    `We would like to publish ${q(a.title)} on Runts.`,
    'Before it can go live we need three things from you: (1) a short confirmation of who you are, (2) a tax form (Form W-9 if you are in the United States, Form W-8BEN if you are not), and (3) your signed license.',
    'We will send the license and a secure way to share the tax form in a separate message. Please do not send tax forms or bank details by ordinary email. Nothing is published or paid until all three are done.',
  ]);
}

export function declinedEmail(a: { name?: string; title?: string; note?: string | null }): Mail {
  const note = cleanNote(a.note);
  return compose(`About ${q(a.title)}`, a.name, [
    `Thank you for sending ${q(a.title)}. We have decided not to publish it on Runts.`,
    ...(note ? [note] : []),
    'You are welcome to send us another story.',
  ]);
}

/** "Sunday, December 20 at 7:00 PM Central Time" for an ISO instant. */
export function centralWhen(iso: string): string {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(d);
  return `${date} at ${time} Central Time`;
}

export function goLiveNoticeEmail(a: { name?: string; title?: string; storyId: string; goLiveAt: string }): Mail {
  const when = centralWhen(a.goLiveAt);
  return compose(`${q(a.title)} goes live on ${when.split(' at ')[0]}`, a.name, [
    `${q(a.title)} will go live on Runts on ${when}. Its page will be here:`, storyUrl(a.storyId),
    'You do not need to do anything.',
  ]);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2026-11" -> "November 2026". Anything else is returned as given. */
export function monthName(m: string): string {
  const x = /^(\d{4})-(\d{2})$/.exec(m);
  return x && +x[2] >= 1 && +x[2] <= 12 ? `${MONTHS[+x[2] - 1]} ${x[1]}` : m;
}

export function statementEmail(a: { name?: string; month: string }): Mail {
  const m = monthName(a.month);
  return compose(`Your Runts statement for ${m} is ready`, a.name, [
    `Your statement for ${m} is ready in the creators portal. It shows how each of your stories did and what it earned.`, PORTAL_URL,
  ]);
}

const METHODS: Record<string, string> = { paypal: 'PayPal', wise: 'Wise', bank: 'bank transfer', other: 'your chosen method' };
export const dollars = (cents: number) => `$${(Math.round(cents) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

export function paymentEmail(a: { name?: string; month: string; amountCents: number; method?: string | null; paidOn?: string | null }): Mail {
  const how = METHODS[(a.method ?? '').toLowerCase()] ?? 'your chosen method';
  const on = a.paidOn && /^\d{4}-\d{2}-\d{2}$/.test(a.paidOn) ? ` on ${a.paidOn}` : '';
  return compose('We sent your Runts payment', a.name, [
    `We sent ${dollars(a.amountCents)}${on} by ${how} for ${monthName(a.month)}. Please allow a few days for it to arrive.`,
    'Your statement and a record of every payment are in the creators portal:', PORTAL_URL,
  ]);
}

export function actionNeededEmail(a: { name?: string; missing: ('tax' | 'payout' | 'license')[] }): Mail {
  const label = { tax: 'your tax form', payout: 'your payout details', license: 'your signed license' } as const;
  const list = a.missing.map(k => label[k]);
  const what = list.length <= 1 ? list[0] ?? 'one more item' : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  return compose('We need one more thing before we can pay you', a.name, [
    `To publish and pay for your stories we still need ${what}. Please reply to this email and we will send you a secure way to share it.`,
    'Please do not send tax forms or bank details by ordinary email.',
  ]);
}

// ── what each kind of record should do ──

/** SubmissionEvent kinds that send an email, and the email they send. Review started, withdrawn and in-production send nothing. */
export function kindForEvent(kind?: string): Kind | null {
  switch (kind) {
    case 'submitted': case 'resubmitted': return 'received';
    case 'changes_requested': return 'changes';
    case 'accepted': return 'accepted';
    case 'declined': return 'declined';
    default: return null;
  }
}

/** Which of the three gates a payee is still missing. Empty = ready. */
export function missingGates(p: { agreementSignedAt?: string | null; taxOnFile?: boolean | null; payoutReady?: boolean | null }): ('tax' | 'payout' | 'license')[] {
  const out: ('tax' | 'payout' | 'license')[] = [];
  if (!p.agreementSignedAt) out.push('license');
  if (!p.taxOnFile) out.push('tax');
  if (!p.payoutReady) out.push('payout');
  return out;
}

export const REMIND_AFTER_DAYS = 14;
export const REMIND_EVERY_DAYS = 14;
export const REMIND_MAX = 3;

/** Whether to send the "one more thing" reminder now. `since` = when the payee's first story was accepted; `sent` = reminders so far; `lastAt` = last one. */
export function shouldRemind(a: { now: Date; since: string | null; sent: number; lastAt: string | null; missing: number }): boolean {
  if (a.missing === 0 || !a.since || a.sent >= REMIND_MAX) return false;
  const day = 86_400_000;
  const base = a.sent === 0 ? a.since : a.lastAt;
  const need = a.sent === 0 ? REMIND_AFTER_DAYS : REMIND_EVERY_DAYS;
  if (!base) return false;
  const t = Date.parse(base);
  return Number.isFinite(t) && a.now.getTime() - t >= need * day;
}
