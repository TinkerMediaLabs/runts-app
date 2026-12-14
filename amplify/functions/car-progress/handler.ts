import { randomUUID } from 'node:crypto';
import { DynamoDBClient, QueryCommand, PutItemCommand, UpdateItemCommand, DeleteItemCommand, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { handleProgress } from './core';
import { applyTick, type CarState } from './ticks';
import { recordListening } from '../listen-report/record';

const db = new DynamoDBClient({});
const T = {
  inProgress: process.env.IN_PROGRESS_TABLE_NAME!,
  pinned: process.env.PINNED_TABLE_NAME!,
  finished: process.env.FINISHED_TABLE_NAME!,
  story: process.env.STORY_TABLE_NAME!,
  user: process.env.USER_TABLE_NAME!,
  listenMonth: process.env.LISTEN_MONTH_TABLE_NAME!,
  listenDay: process.env.LISTEN_DAY_TABLE_NAME!,
  carState: process.env.CAR_LISTEN_STATE_TABLE_NAME!,
};
const STATE_LIFETIME_SECONDS = 2 * 24 * 3600;      // the table's TTL removes a state row two days after its last tick

// Server-made sitting ids for the car: letters and digits, 8 to 40 characters (what the listening record accepts).
const newSittingId = () => `car${randomUUID().replace(/-/g, '')}`.slice(0, 40);

async function readState(id: string): Promise<CarState | null> {
  const res = await db.send(new GetItemCommand({ TableName: T.carState, Key: { id: { S: id } }, ConsistentRead: true }));
  const i = res.Item;
  if (!i) return null;
  return {
    lastTs: Number(i.lastTs?.N ?? 0), lastPos: Number(i.lastPos?.N ?? 0), sittingId: i.sittingId?.S ?? '',
    seconds: Number(i.seconds?.N ?? 0), reported: Number(i.reported?.N ?? 0),
  };
}

// Conditional on the stored last tick still being the one that was read, so two ticks at once cannot both credit the same time.
// Losing the race is harmless: the next tick measures from the stored one and covers both.
async function writeState(id: string, who: { userId: string; storyId: string }, next: CarState, prev: CarState | null, nowIso: string): Promise<boolean> {
  try {
    await db.send(new PutItemCommand({
      TableName: T.carState,
      Item: {
        id: { S: id }, __typename: { S: 'CarListenState' }, userId: { S: who.userId }, storyId: { S: who.storyId },
        lastTs: { N: String(next.lastTs) }, lastPos: { N: String(next.lastPos) }, sittingId: { S: next.sittingId },
        seconds: { N: String(next.seconds) }, reported: { N: String(next.reported) },
        expiresAt: { N: String(Math.floor(Date.now() / 1000) + STATE_LIFETIME_SECONDS) },
        createdAt: { S: nowIso }, updatedAt: { S: nowIso },
      },
      ...(prev
        ? { ConditionExpression: 'lastTs = :t', ExpressionAttributeValues: { ':t': { N: String(prev.lastTs) } } }
        : { ConditionExpression: 'attribute_not_exists(id)' }),
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}
const INDEX = 'byUserAndStory';

const rowsFor = async (table: string, userId: string, storyId: string) =>
  (await db.send(new QueryCommand({
    TableName: table,
    IndexName: INDEX,
    KeyConditionExpression: 'userId = :u AND storyId = :s',
    ExpressionAttributeValues: { ':u': { S: userId }, ':s': { S: storyId } },
    Limit: 10,
  }))).Items ?? [];

const deleteRows = async (table: string, rows: any[]) => {
  for (const r of rows) await db.send(new DeleteItemCommand({ TableName: table, Key: { id: r.id } }));
};

const base = (typename: string, owner: string, now: string) => ({
  id: { S: randomUUID() }, __typename: { S: typename }, owner: { S: owner },
  createdAt: { S: now }, updatedAt: { S: now },
});

export const handler = async (event: any) => {
  const out = await handleProgress(
    {
      authorization: event.headers?.authorization,
      body: event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body,
    },
    {
      secret: process.env.CAR_PASS_SECRET ?? '',
      now: () => Date.now(),

      listen: async ({ userId, storyId, ts, position, final }) => {
        const id = `${userId}#${storyId}`;
        const prev = await readState(id);
        const r = applyTick(prev, { ts, position }, newSittingId, final);
        if (r.save && r.state && !(await writeState(id, { userId, storyId }, r.state, prev, new Date().toISOString()))) return;
        if (r.report) {
          await recordListening({ month: T.listenMonth, day: T.listenDay, story: T.story }, { userId, storyId, sittingId: r.report.sittingId, seconds: r.report.seconds, now: Date.now() });
        }
      },

      saveProgress: async ({ userId, owner, storyId, position }) => {
        const now = new Date().toISOString();
        const existing = await rowsFor(T.inProgress, userId, storyId);
        if (existing.length) {
          await db.send(new UpdateItemCommand({
            TableName: T.inProgress,
            Key: { id: existing[0].id },
            UpdateExpression: 'SET progressSeconds = :p, lastListenedAt = :t, updatedAt = :t',
            ExpressionAttributeValues: { ':p': { N: String(position) }, ':t': { S: now } },
          }));
        } else {
          await db.send(new PutItemCommand({
            TableName: T.inProgress,
            Item: {
              ...base('UserInProgressStory', owner, now),
              userId: { S: userId }, storyId: { S: storyId },
              progressSeconds: { N: String(position) }, lastListenedAt: { S: now },
            },
          }));
        }
      },

      finish: async ({ userId, owner, storyId }) => {
        const now = new Date().toISOString();
        const already = await rowsFor(T.finished, userId, storyId);
        if (!already.length) {
          await db.send(new PutItemCommand({
            TableName: T.finished,
            Item: { ...base('UserFinishedStory', owner, now), userId: { S: userId }, storyId: { S: storyId }, finishedAt: { S: now } },
          }));
          try {
            const story = (await db.send(new GetItemCommand({ TableName: T.story, Key: { id: { S: storyId } } }))).Item;
            await db.send(new UpdateItemCommand({
              TableName: T.user,
              Key: { id: { S: userId } },
              ConditionExpression: 'attribute_exists(id)',
              UpdateExpression: 'ADD totalStoriesFinished :one, totalListenSeconds :d',
              ExpressionAttributeValues: { ':one': { N: '1' }, ':d': { N: story?.duration?.N ?? '0' } },
            }));
          } catch (e) {
            console.warn('car-progress: could not update listening totals', e);
          }
        }
        await deleteRows(T.pinned, await rowsFor(T.pinned, userId, storyId));
        await deleteRows(T.inProgress, await rowsFor(T.inProgress, userId, storyId));
      },
    },
  );
  return { statusCode: out.status };
};
