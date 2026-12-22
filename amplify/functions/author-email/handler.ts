import { unmarshall } from '@aws-sdk/util-dynamodb';
import {
  acceptedEmail, actionNeededEmail, changesEmail, declinedEmail, goLiveNoticeEmail, kindForEvent, missingGates, modeFrom, paymentEmail, pickRecipient,
  receivedEmail, redirectFrom, shouldRemind, statementEmail, type Kind, type Mail,
} from './core';
import { acceptedPayees, claim, readPayee, readStory, readSubmission, reminderState, sendMail, statementPayees, unclaim } from './store';

// Emails to authors (specs section 102s). One function, several triggers:
//   SubmissionEvent stream  -> received, changes requested, accepted, declined
//   ScheduledRelease stream -> "your story goes live on ..."
//   PoolRun stream          -> "your statement is ready" when a month is approved
//   Payout stream           -> "we sent your payment"
//   a daily schedule        -> "one more thing" reminders (tax, payout, license)
// Each email is claimed once in AuthorEmailLog (a key per event), so stream retries never send twice. Only production sends; other
// environments log what they would send, unless AUTHOR_EMAIL_MODE is 'send' (optionally with AUTHOR_EMAIL_REDIRECT_TO).
type Sent = { sent: number; skipped: number };
const env = () => ({ mode: modeFrom({ GOLIVE_EMAIL_MODE: process.env.AUTHOR_EMAIL_MODE, GOLIVE_EMAIL_REDIRECT_TO: process.env.AUTHOR_EMAIL_REDIRECT_TO }), redirect: redirectFrom({ GOLIVE_EMAIL_MODE: process.env.AUTHOR_EMAIL_MODE, GOLIVE_EMAIL_REDIRECT_TO: process.env.AUTHOR_EMAIL_REDIRECT_TO }) });

async function deliver(key: string, kind: Kind, payeeId: string, build: (name?: string) => Mail, tally: Sent): Promise<void> {
  const payee = await readPayee(payeeId);
  const to = pickRecipient(payee);
  if (!to) { console.log('author-email: no usable email for payee', payeeId, kind); tally.skipped++; return; }
  const { mode, redirect } = env();
  const mail = build(payee?.name);
  if (redirect) mail.subject = `[TEST for ${to}] ${mail.subject}`;
  if (mode === 'log') { console.log('author-email (log only):', redirect ?? to, kind, mail.subject); tally.skipped++; return; }
  if (!(await claim(key, kind, payeeId, new Date().toISOString()))) { tally.skipped++; return; }
  try { await sendMail(redirect ?? to, mail); tally.sent++; }
  catch (e) { await unclaim(key).catch(() => undefined); throw e; }
}

async function onSubmissionEvent(img: any, tally: Sent) {
  const kind = kindForEvent(img.kind);
  if (!kind) return;
  const sub = await readSubmission(img.submissionId);
  if (!sub?.payeeId) { tally.skipped++; return; }
  const title = sub.title; const note = img.note;
  const build = (name?: string): Mail =>
    kind === 'received' ? receivedEmail({ name, title })
    : kind === 'changes' ? changesEmail({ name, title, note })
    : kind === 'accepted' ? acceptedEmail({ name, title })
    : declinedEmail({ name, title, note });
  await deliver(`sub#${img.id}`, kind, sub.payeeId, build, tally);
}

async function onRelease(oldImg: any, img: any, tally: Sent) {
  if (img.status !== 'PENDING' || !img.goLiveAt) return;
  if (oldImg && oldImg.status === 'PENDING' && oldImg.goLiveAt === img.goLiveAt) return;   // nothing new about the date
  if (Date.parse(img.goLiveAt) <= Date.now()) return;                                       // already due: the go-live email covers it
  const story = await readStory(img.storyId);
  if (!story?.poolPayeeId) { tally.skipped++; return; }
  await deliver(`release#${img.storyId}#${img.goLiveAt}`, 'golive-notice', story.poolPayeeId,
    name => goLiveNoticeEmail({ name, title: story.title ?? img.title, storyId: img.storyId, goLiveAt: img.goLiveAt }), tally);
}

async function onRun(oldImg: any, img: any, tally: Sent) {
  if (img.status !== 'approved' || oldImg?.status === 'approved') return;
  for (const payeeId of await statementPayees(img.month)) {
    await deliver(`statement#${img.month}#${payeeId}`, 'statement', payeeId, name => statementEmail({ name, month: img.month }), tally);
  }
}

async function onPayout(img: any, tally: Sent) {
  if (img.voidedAt || !img.payeeId || typeof img.amountCents !== 'number' || img.amountCents <= 0) return;
  await deliver(`payout#${img.id}`, 'payment', img.payeeId,
    name => paymentEmail({ name, month: img.month, amountCents: img.amountCents, method: img.method, paidOn: img.paidOn }), tally);
}

async function reminders(tally: Sent) {
  const now = new Date();
  for (const [payeeId, since] of await acceptedPayees()) {
    const payee = await readPayee(payeeId);
    if (!payee) continue;
    const missing = missingGates(payee);
    const st = await reminderState(payeeId);
    if (!shouldRemind({ now, since, sent: st.sent, lastAt: st.lastAt, missing: missing.length })) continue;
    await deliver(`action#${payeeId}#${st.sent + 1}`, 'action-needed', payeeId, name => actionNeededEmail({ name, missing }), tally);
  }
}

export const handler = async (event: any): Promise<Sent> => {
  const tally: Sent = { sent: 0, skipped: 0 };
  if (!event?.Records) { await reminders(tally); return tally; }   // the daily schedule has no records
  for (const rec of event.Records) {
    const arn: string = rec.eventSourceARN ?? '';
    const oldImg = rec.dynamodb?.OldImage ? unmarshall(rec.dynamodb.OldImage as any) : null;
    const img = rec.dynamodb?.NewImage ? unmarshall(rec.dynamodb.NewImage as any) : null;
    if (!img) continue;
    if (arn.includes(`:table/${process.env.SUBMISSION_EVENT_TABLE_NAME}/`)) { if (rec.eventName === 'INSERT') await onSubmissionEvent(img, tally); }
    else if (arn.includes(`:table/${process.env.RELEASE_TABLE_NAME}/`)) await onRelease(oldImg, img, tally);
    else if (arn.includes(`:table/${process.env.RUN_TABLE_NAME}/`)) await onRun(oldImg, img, tally);
    else if (arn.includes(`:table/${process.env.PAYOUT_TABLE_NAME}/`)) await onPayout(img, tally);
  }
  return tally;
};
