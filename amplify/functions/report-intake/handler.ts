import { DynamoDBClient, GetItemCommand, QueryCommand, UpdateItemCommand, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { DynamoDBStreamEvent, DynamoDBRecord } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { judgeReport, reporterFrom, cleanReason, alertMessage, shouldHide, reasonsText, HIDDEN_COMMENT_TEXT, type ReporterRow } from './core';

// Runs on every new CommentReport. The device writes that row itself, so its contents cannot be trusted: this
// re-reads the real comment, fixes the snapshot and the reporter, drops reports that should not count (unknown
// comment, own comment, duplicates, more than 10 an hour), and tells the moderators about the rest.
const db = new DynamoDBClient({});
const sns = new SNSClient({});
const REPORT_TABLE = process.env.COMMENT_REPORT_TABLE_NAME!;
const COMMENT_TABLE = process.env.COMMENT_TABLE_NAME!;
const FLAG_TABLE = process.env.COMMENT_FLAG_TABLE_NAME!;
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

  const flag = await flagReport({
    commentId: String(row.commentId), storyId: snapshot.storyId, commentUserId: snapshot.commentUserId,
    commentUserName: snapshot.commentUserName, content: snapshot.commentContent, reporterId, reason, nowIso,
    commentAlreadyHidden: !!comment!.hiddenAt,
  });

  const msg = alertMessage({
    reason, commentUserName: snapshot.commentUserName, commentContent: snapshot.commentContent,
    reportCount: flag.count, hidden: flag.hiddenNow,
  });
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

// One CommentFlag row per reported comment: who (distinct people), why, the real text, and whether it is hidden.
// Reporters and reasons are DynamoDB string sets (ADD is safe to repeat if the stream retries); the readable
// reportCount and reasons are written after. After a review, the next report starts the row again from one.
async function flagReport(a: {
  commentId: string; storyId: string; commentUserId: string; commentUserName: string; content: string;
  reporterId: string; reason: string; nowIso: string; commentAlreadyHidden: boolean;
}): Promise<{ count: number; hiddenNow: boolean }> {
  const key = { id: { S: a.commentId } };
  const existing = await db.send(new GetItemCommand({ TableName: FLAG_TABLE, Key: key }));
  const wasHidden = existing.Item?.hidden?.BOOL === true;
  const reopen = !existing.Item || existing.Item.status?.S === 'reviewed';
  let count = 1;
  let reasons = [a.reason];

  let started = false;
  if (reopen) {
    try {
      await db.send(new UpdateItemCommand({
        TableName: FLAG_TABLE,
        Key: key,
        ConditionExpression: 'attribute_not_exists(id) OR #st = :reviewed',
        UpdateExpression: 'SET storyId = :s, commentUserId = :cu, commentUserName = :cn, originalContent = :c, reporterIds = :ids, reasonSet = :rs, '
          + 'reasons = :rt, reportCount = :one, firstReportedAt = :t, lastReportedAt = :t, #st = :open, hidden = :f, '
          + 'createdAt = if_not_exists(createdAt, :t), updatedAt = :t, __typename = :tn '
          + 'REMOVE hiddenAt, reviewedBy, reviewedAt, outcome',
        ExpressionAttributeNames: { '#st': 'status' },
        ExpressionAttributeValues: {
          ':s': { S: a.storyId }, ':cu': { S: a.commentUserId }, ':cn': { S: a.commentUserName }, ':c': { S: a.content },
          ':ids': { SS: [a.reporterId] }, ':rs': { SS: [a.reason] }, ':rt': { S: a.reason }, ':one': { N: '1' }, ':t': { S: a.nowIso },
          ':open': { S: 'open' }, ':reviewed': { S: 'reviewed' }, ':f': { BOOL: false }, ':tn': { S: 'CommentFlag' },
        },
      }));
      started = true;
    } catch (err: any) {
      if (err?.name !== 'ConditionalCheckFailedException') throw err;   // someone else just created it: add to it below
    }
  }

  if (!started) {
    const res = await db.send(new UpdateItemCommand({
      TableName: FLAG_TABLE,
      Key: key,
      // While the comment is hidden its stored text is the placeholder, so the real text is only refreshed before that.
      UpdateExpression: 'ADD reporterIds :ids, reasonSet :rs SET lastReportedAt = :t, updatedAt = :t, commentUserName = :cn'
        + (wasHidden || a.commentAlreadyHidden ? '' : ', originalContent = :c'),
      ExpressionAttributeValues: {
        ':ids': { SS: [a.reporterId] }, ':rs': { SS: [a.reason] }, ':t': { S: a.nowIso }, ':cn': { S: a.commentUserName },
        ...(wasHidden || a.commentAlreadyHidden ? {} : { ':c': { S: a.content } }),
      },
      ReturnValues: 'ALL_NEW',
    }));
    count = res.Attributes?.reporterIds?.SS?.length ?? 1;
    reasons = res.Attributes?.reasonSet?.SS ?? [a.reason];
    await db.send(new UpdateItemCommand({
      TableName: FLAG_TABLE,
      Key: key,
      UpdateExpression: 'SET reportCount = :n, reasons = :rt',
      ExpressionAttributeValues: { ':n': { N: String(count) }, ':rt': { S: reasonsText(reasons) } },
    }));
  }

  let hiddenNow = false;
  if (shouldHide(count, wasHidden || a.commentAlreadyHidden)) hiddenNow = await hideComment(a.commentId, a.nowIso);
  if (hiddenNow) {
    await db.send(new UpdateItemCommand({
      TableName: FLAG_TABLE,
      Key: key,
      UpdateExpression: 'SET hidden = :tr, hiddenAt = :t',
      ExpressionAttributeValues: { ':tr': { BOOL: true }, ':t': { S: a.nowIso } },
    }));
  }
  return { count, hiddenNow };
}

// Replaces the comment's text for everyone (every app version) with a notice; the real text is kept in the flag.
// False when it was already hidden or no longer exists.
async function hideComment(commentId: string, nowIso: string): Promise<boolean> {
  try {
    await db.send(new UpdateItemCommand({
      TableName: COMMENT_TABLE,
      Key: { id: { S: commentId } },
      ConditionExpression: 'attribute_exists(id) AND (attribute_not_exists(hiddenAt) OR attribute_type(hiddenAt, :nul))',
      UpdateExpression: 'SET content = :ph, hiddenAt = :t',
      ExpressionAttributeValues: { ':ph': { S: HIDDEN_COMMENT_TEXT }, ':t': { S: nowIso }, ':nul': { S: 'NULL' } },
    }));
    return true;
  } catch (err: any) {
    if (err?.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}
