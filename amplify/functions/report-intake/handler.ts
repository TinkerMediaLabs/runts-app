import { DynamoDBClient, GetItemCommand, QueryCommand, UpdateItemCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { DynamoDBStreamEvent, DynamoDBRecord } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { judgeReport, reporterFrom, cleanReason, alertMessage, type ReporterRow } from './core';

// Runs on every new CommentReport. The device writes that row itself, so its contents cannot be trusted: this
// re-reads the real comment, fixes the snapshot and the reporter, drops reports that should not count (unknown
// comment, own comment, duplicates, more than 10 an hour), and tells the moderators about the rest.
const db = new DynamoDBClient({});
const sns = new SNSClient({});
const REPORT_TABLE = process.env.COMMENT_REPORT_TABLE_NAME!;
const COMMENT_TABLE = process.env.COMMENT_TABLE_NAME!;
const TOPIC_ARN = process.env.MODERATION_TOPIC_ARN;

export const handler = async (event: DynamoDBStreamEvent) => {
  for (const record of event.Records) {
    try {
      await processRecord(record);
    } catch (err) {
      console.error('report-intake error:', JSON.stringify(err), (err as any)?.message);
      throw err;   // lets the stream retry; the failure queue catches what still fails
    }
  }
};

async function processRecord(record: DynamoDBRecord) {
  if (record.eventName !== 'INSERT' || !record.dynamodb?.NewImage) return;
  const row: any = unmarshall(record.dynamodb.NewImage as any);
  if (!row.id || !row.commentId) return;

  const nowMs = record.dynamodb.ApproximateCreationDateTime ? record.dynamodb.ApproximateCreationDateTime * 1000 : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const reporterId = reporterFrom(row.owner, row.userId);

  const commentRes = await db.send(new GetItemCommand({ TableName: COMMENT_TABLE, Key: { id: { S: String(row.commentId) } } }));
  const comment = commentRes.Item ? unmarshall(commentRes.Item) : null;

  const mine: ReporterRow = { id: row.id, commentId: String(row.commentId), createdAt: nowIso };
  const rows = await reporterRows(reporterId, mine);
  const verdict = judgeReport(mine, comment as any, reporterId, rows, nowMs);

  if (!verdict.keep) {
    console.log('report dropped:', verdict.reason, row.id);
    await db.send(new DeleteItemCommand({ TableName: REPORT_TABLE, Key: { id: { S: row.id } } }));
    return;
  }

  // Overwrite what the device sent with what is true.
  const reason = cleanReason(row.reason);
  const snapshot = {
    userId: reporterId,
    storyId: String(comment!.storyId ?? row.storyId ?? ''),
    commentContent: String(comment!.content ?? '').slice(0, 1000),
    commentUserId: String(comment!.userId ?? ''),
    commentUserName: String(comment!.userName ?? ''),
    reason,
    status: 'open',
    createdAt: nowIso,
  };
  await db.send(new UpdateItemCommand({
    TableName: REPORT_TABLE,
    Key: { id: { S: row.id } },
    ConditionExpression: 'attribute_exists(id)',
    UpdateExpression: 'SET userId = :u, storyId = :s, commentContent = :c, commentUserId = :cu, commentUserName = :cn, reason = :r, #st = :o, createdAt = :t',
    ExpressionAttributeNames: { '#st': 'status' },
    ExpressionAttributeValues: {
      ':u': { S: snapshot.userId }, ':s': { S: snapshot.storyId }, ':c': { S: snapshot.commentContent },
      ':cu': { S: snapshot.commentUserId }, ':cn': { S: snapshot.commentUserName }, ':r': { S: reason },
      ':o': { S: 'open' }, ':t': { S: nowIso },
    },
  }));

  const msg = alertMessage({ reason, commentUserName: snapshot.commentUserName, commentContent: snapshot.commentContent });
  if (!TOPIC_ARN) { console.log('moderation alert (no topic):', msg.subject); return; }
  try {
    await sns.send(new PublishCommand({ TopicArn: TOPIC_ARN, Subject: msg.subject.slice(0, 99), Message: msg.body }));
  } catch (err) {
    console.error('moderation alert failed:', (err as any)?.message);   // the report is kept; the reminder still catches it
  }
}

// Every report this person has (their count is small), through the reporter + comment index.
async function reporterRows(reporterId: string, mine: ReporterRow): Promise<ReporterRow[]> {
  const out: ReporterRow[] = [mine];
  let key: any;
  let pages = 0;
  do {
    const res: any = await db.send(new QueryCommand({
      TableName: REPORT_TABLE,
      IndexName: 'byUserAndComment',
      KeyConditionExpression: 'userId = :u',
      ExpressionAttributeValues: { ':u': { S: reporterId } },
      ProjectionExpression: 'id, commentId, createdAt',
      ExclusiveStartKey: key,
    }));
    for (const i of res.Items ?? []) {
      const id = i.id?.S;
      if (id && id !== mine.id) out.push({ id, commentId: i.commentId?.S ?? '', createdAt: i.createdAt?.S ?? '' });
    }
    key = res.LastEvaluatedKey;
  } while (key && ++pages < 10);
  return out;
}
