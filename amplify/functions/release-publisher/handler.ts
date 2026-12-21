import { DynamoDBClient, QueryCommand, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { isDue, readinessProblems, livePatch } from './core';

// Every 5 minutes. Finds ScheduledRelease rows with status PENDING whose time has come and puts each story live:
// live = 'true', liveAt = the scheduled time, publishedAt = the scheduled time. The Story table's streams then do the
// rest exactly as for a hand publish (tag-index-sync mirrors, notify-story-stream sends the new-story push).
// Safe to run twice: a story already live is simply marked DONE. A story that is not ready is marked FAILED and an alert is emailed.
const db = new DynamoDBClient({});
const sns = new SNSClient({});
const STORY_TABLE = process.env.STORY_TABLE_NAME!;
const RELEASE_TABLE = process.env.RELEASE_TABLE_NAME!;
const TOPIC_ARN = process.env.ALERT_TOPIC_ARN;
const MAX_PER_RUN = 50;

async function mark(id: string, status: string, note: string) {
  await db.send(new UpdateItemCommand({
    TableName: RELEASE_TABLE, Key: { id: { S: id } },
    UpdateExpression: 'SET #s = :s, note = :n, doneAt = :t, updatedAt = :t',
    ConditionExpression: '#s = :p',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':s': { S: status }, ':n': { S: note.slice(0, 500) }, ':t': { S: new Date().toISOString() }, ':p': { S: 'PENDING' } },
  })).catch((e: any) => { if (e?.name !== 'ConditionalCheckFailedException') throw e; });
}

export const handler = async () => {
  const now = new Date();
  const due: any[] = [];
  let key: any;
  do {
    const res: any = await db.send(new QueryCommand({
      TableName: RELEASE_TABLE,
      IndexName: 'byStatusAndGoLiveAt',
      KeyConditionExpression: '#s = :p AND goLiveAt <= :now',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':p': { S: 'PENDING' }, ':now': { S: now.toISOString() } },
      ExclusiveStartKey: key,
    }));
    for (const it of res.Items ?? []) due.push(unmarshall(it));
    key = res.LastEvaluatedKey;
  } while (key && due.length < MAX_PER_RUN);

  const failures: string[] = [];
  let published = 0;
  for (const rel of due.slice(0, MAX_PER_RUN)) {
    const id: string = rel.id;
    if (!isDue(rel.goLiveAt, now)) continue;
    try {
      const got = await db.send(new GetItemCommand({ TableName: STORY_TABLE, Key: { id: { S: id } } }));
      const story: any = got.Item ? unmarshall(got.Item) : undefined;
      if (story?.live === 'true') { await mark(id, 'DONE', 'already live'); continue; }
      const problems = readinessProblems(story);
      if (problems.length) {
        await mark(id, 'FAILED', `not ready: ${problems.join(', ')}`);
        failures.push(`${story?.title ?? id}: ${problems.join(', ')}`);
        continue;
      }
      const p = livePatch(story, rel.goLiveAt);
      try {
        await db.send(new UpdateItemCommand({
          TableName: STORY_TABLE, Key: { id: { S: id } },
          UpdateExpression: 'SET #live = :live, liveAt = :la, publishedAt = :pa, publishedYear = :py',
          ConditionExpression: 'attribute_exists(id) AND (attribute_not_exists(#live) OR #live <> :live)',
          ExpressionAttributeNames: { '#live': 'live' },
          ExpressionAttributeValues: { ':live': { S: p.live }, ':la': { S: p.liveAt }, ':pa': { S: p.publishedAt }, ':py': { N: String(p.publishedYear) } },
        }));
        published++;
        await mark(id, 'DONE', 'published');
      } catch (e: any) {
        if (e?.name === 'ConditionalCheckFailedException') await mark(id, 'DONE', 'already live');
        else throw e;
      }
    } catch (e: any) {
      // Left PENDING so the next run retries; a lasting error also shows in the function error alarm.
      console.error('release failed', id, e?.message);
      failures.push(`${id}: ${e?.message ?? 'error'} (will retry)`);
    }
  }

  if (failures.length && TOPIC_ARN) {
    await sns.send(new PublishCommand({
      TopicArn: TOPIC_ARN,
      Subject: `Runts: ${failures.length} scheduled release(s) need attention`.slice(0, 99),
      Message: `These scheduled stories did not go live:\n\n${failures.join('\n')}\n\nFix them in the CMS (Release queue) and schedule again.`,
    }));
  }
  return { due: due.length, published, failed: failures.length };
};
