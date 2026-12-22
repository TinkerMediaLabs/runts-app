import type { DynamoDBStreamEvent } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { wentLive, pickRecipient, buildEmail, modeFrom, redirectFrom, type StoryImage } from './core';
import { readPayee, claimEmail, releaseEmail, sendMail } from './store';

// Story table stream. When a story with a payee goes live (CMS "Publish now" or the release queue), the payee gets one email.
// Once per story ever (goLiveEmailAt). Stories with no payee (Runts-owned) send nothing. Only production sends; other
// environments log what they would send, unless GOLIVE_EMAIL_MODE is switched to 'send' (optionally with GOLIVE_EMAIL_REDIRECT_TO).
export const handler = async (event: DynamoDBStreamEvent): Promise<{ sent: number; skipped: number }> => {
  const mode = modeFrom(process.env);
  const redirect = redirectFrom(process.env);
  let sent = 0, skipped = 0;
  for (const rec of event.Records) {
    const oldImg = rec.dynamodb?.OldImage ? (unmarshall(rec.dynamodb.OldImage as any) as StoryImage) : null;
    const newImg = rec.dynamodb?.NewImage ? (unmarshall(rec.dynamodb.NewImage as any) as StoryImage) : null;
    if (!wentLive(rec.eventName, oldImg, newImg) || !newImg) continue;
    const storyId = newImg.id;
    if (!storyId || !newImg.poolPayeeId || newImg.goLiveEmailAt) { skipped++; continue; }

    const payee = await readPayee(newImg.poolPayeeId);
    const to = pickRecipient(payee);
    if (!to) { console.log('golive-email: no usable email for payee', newImg.poolPayeeId, 'story', storyId); skipped++; continue; }

    const mail = buildEmail({ title: newImg.title, payeeName: payee?.name, storyId });
    const target = redirect ?? to;
    if (redirect) mail.subject = `[TEST for ${to}] ${mail.subject}`;
    if (mode === 'log') { console.log('golive-email (log only):', target, mail.subject); skipped++; continue; }

    if (!(await claimEmail(storyId, new Date().toISOString()))) { skipped++; continue; }
    try {
      await sendMail(target, mail);
      sent++;
    } catch (e) {
      await releaseEmail(storyId).catch(() => undefined);   // let the retry send it
      throw e;
    }
  }
  return { sent, skipped };
};
