// The real reads and writes for author-email (see handler.ts, core.ts, specs section 102s).
import { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, QueryCommand, ScanCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { FROM_ADDRESS, type Mail } from './core';

const db = new DynamoDBClient({});
const ses = new SESv2Client({});
const T = {
  payee: process.env.PAYEE_TABLE_NAME!,
  submission: process.env.SUBMISSION_TABLE_NAME!,
  story: process.env.STORY_TABLE_NAME!,
  statement: process.env.STATEMENT_TABLE_NAME!,
  log: process.env.EMAIL_LOG_TABLE_NAME!,
};

export type Payee = { id: string; name?: string; email?: string; loginEmail?: string; agreementSignedAt?: string; taxOnFile?: boolean; payoutReady?: boolean };

export async function readPayee(payeeId: string): Promise<Payee | null> {
  const r = await db.send(new GetItemCommand({ TableName: T.payee, Key: { id: { S: payeeId } } }));
  return r.Item ? (unmarshall(r.Item) as Payee) : null;
}

export async function readSubmission(id: string): Promise<{ payeeId?: string; title?: string } | null> {
  const r = await db.send(new GetItemCommand({ TableName: T.submission, Key: { id: { S: id } }, ProjectionExpression: 'payeeId, title' }));
  return r.Item ? (unmarshall(r.Item) as any) : null;
}

export async function readStory(id: string): Promise<{ title?: string; poolPayeeId?: string } | null> {
  const r = await db.send(new GetItemCommand({ TableName: T.story, Key: { id: { S: id } }, ProjectionExpression: 'title, poolPayeeId' }));
  return r.Item ? (unmarshall(r.Item) as any) : null;
}

/** Every statement of a month (payee ids), through the byMonth index. */
export async function statementPayees(month: string): Promise<string[]> {
  const out: string[] = [];
  let key: any;
  do {
    const r: any = await db.send(new QueryCommand({
      TableName: T.statement, IndexName: 'byMonth', KeyConditionExpression: '#m = :m',
      ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } }, ExclusiveStartKey: key,
    }));
    for (const it of r.Items ?? []) out.push(it.payeeId.S);
    key = r.LastEvaluatedKey;
  } while (key);
  return out;
}

/** Payees with an accepted submission (or one in production), with the time of the earliest one. For the reminder email. */
export async function acceptedPayees(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let key: any;
  do {
    const r: any = await db.send(new ScanCommand({
      TableName: T.submission, ProjectionExpression: 'payeeId, #s, updatedAt',
      FilterExpression: '#s IN (:a, :p)', ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':a': { S: 'ACCEPTED' }, ':p': { S: 'IN_PRODUCTION' } }, ExclusiveStartKey: key,
    }));
    for (const it of r.Items ?? []) {
      const id = it.payeeId?.S, at = it.updatedAt?.S;
      if (!id || !at) continue;
      const cur = out.get(id);
      if (!cur || at < cur) out.set(id, at);
    }
    key = r.LastEvaluatedKey;
  } while (key);
  return out;
}

/** Records that an email is being sent. false when this key was already used, so a retry never sends twice. AuthorEmailLog rows are never deleted by the app. */
export async function claim(key: string, kind: string, payeeId: string, nowIso: string): Promise<boolean> {
  try {
    await db.send(new PutItemCommand({
      TableName: T.log, ConditionExpression: 'attribute_not_exists(id)',
      Item: { id: { S: key }, kind: { S: kind }, payeeId: { S: payeeId }, sentAt: { S: nowIso }, __typename: { S: 'AuthorEmailLog' }, createdAt: { S: nowIso }, updatedAt: { S: nowIso } },
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

/** Undoes a claim after a failed send, so the retry can send. */
export async function unclaim(key: string): Promise<void> {
  await db.send(new DeleteItemCommand({ TableName: T.log, Key: { id: { S: key } } }));
}

/** How many reminders a payee has had, and when the last one went. */
export async function reminderState(payeeId: string): Promise<{ sent: number; lastAt: string | null }> {
  let sent = 0; let lastAt: string | null = null;
  for (let n = 1; n <= 3; n++) {
    const r = await db.send(new GetItemCommand({ TableName: T.log, Key: { id: { S: `action#${payeeId}#${n}` } }, ProjectionExpression: 'sentAt' }));
    if (!r.Item) break;
    sent = n; lastAt = r.Item.sentAt?.S ?? null;
  }
  return { sent, lastAt };
}

export async function sendMail(to: string, mail: Mail): Promise<void> {
  await ses.send(new SendEmailCommand({
    FromEmailAddress: FROM_ADDRESS,
    Destination: { ToAddresses: [to] },
    Content: { Simple: {
      Subject: { Data: mail.subject, Charset: 'UTF-8' },
      Body: { Text: { Data: mail.text, Charset: 'UTF-8' }, Html: { Data: mail.html, Charset: 'UTF-8' } },
    } },
  }));
}
