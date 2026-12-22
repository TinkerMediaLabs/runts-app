import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { FROM_ADDRESS } from './core';

const db = new DynamoDBClient({});
const ses = new SESv2Client({});
const STORY_TABLE = process.env.STORY_TABLE_NAME!;
const PAYEE_TABLE = process.env.PAYEE_TABLE_NAME!;

export type Payee = { name?: string; email?: string; loginEmail?: string };

export async function readPayee(payeeId: string): Promise<Payee | null> {
  const r = await db.send(new GetItemCommand({
    TableName: PAYEE_TABLE,
    Key: { id: { S: payeeId } },
    ProjectionExpression: '#n, #e, #le',
    ExpressionAttributeNames: { '#n': 'name', '#e': 'email', '#le': 'loginEmail' },
  }));
  if (!r.Item) return null;
  return { name: r.Item.name?.S, email: r.Item.email?.S, loginEmail: r.Item.loginEmail?.S };
}

/** Marks the story as emailed. Returns false when it already was (another run got there first), so one story never sends twice.
 *  goLiveEmailAt is a plain attribute outside the data model (no schema change); the CMS never writes it. */
export async function claimEmail(storyId: string, nowIso: string): Promise<boolean> {
  try {
    await db.send(new UpdateItemCommand({
      TableName: STORY_TABLE,
      Key: { id: { S: storyId } },
      UpdateExpression: 'SET goLiveEmailAt = :t',
      ConditionExpression: 'attribute_exists(id) AND attribute_not_exists(goLiveEmailAt)',
      ExpressionAttributeValues: { ':t': { S: nowIso } },
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

/** Undoes the mark after a failed send, so the retry can send. */
export async function releaseEmail(storyId: string): Promise<void> {
  await db.send(new UpdateItemCommand({
    TableName: STORY_TABLE,
    Key: { id: { S: storyId } },
    UpdateExpression: 'REMOVE goLiveEmailAt',
    ConditionExpression: 'attribute_exists(id)',
  }));
}

export async function sendMail(to: string, mail: { subject: string; text: string; html: string }): Promise<void> {
  await ses.send(new SendEmailCommand({
    FromEmailAddress: FROM_ADDRESS,
    Destination: { ToAddresses: [to] },
    Content: { Simple: {
      Subject: { Data: mail.subject, Charset: 'UTF-8' },
      Body: { Text: { Data: mail.text, Charset: 'UTF-8' }, Html: { Data: mail.html, Charset: 'UTF-8' } },
    } },
  }));
}
