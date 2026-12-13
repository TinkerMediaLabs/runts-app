// The real reads and writes for the listening record (see core.ts for the rules and specs 85.1).
//   ListenMonth: one row per person, story and month. id = `${userId}#${storyId}#${month}`.
//   ListenDay:   how many seconds a person has had counted today. id = `${userId}#${day}`; expires by itself (TTL `expiresAt`).
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { emptyRow, monthExpiry, type ListenRow } from './core';

const dynamo = new DynamoDBClient({});

export type MonthRecord = { row: ListenRow; version: number } | null;

export async function readMonth(table: string, id: string): Promise<MonthRecord> {
  const res = await dynamo.send(new GetItemCommand({ TableName: table, Key: { id: { S: id } }, ConsistentRead: true }));
  if (!res.Item) return null;
  let sittings: Record<string, number> = {};
  try { sittings = JSON.parse(res.Item.sittings?.S ?? '{}'); } catch { sittings = {}; }
  return {
    row: { ...emptyRow(), sittings, totalSeconds: Number(res.Item.totalSeconds?.N ?? 0) },
    version: Number(res.Item.version?.N ?? 0),
  };
}

// Conditional on the stored version still being the one that was read, so two reports at once cannot overwrite each other.
export async function writeMonth(
  table: string, id: string, who: { userId: string; storyId: string; month: string },
  next: ListenRow, prev: MonthRecord, nowIso: string,
): Promise<boolean> {
  try {
    await dynamo.send(new PutItemCommand({
      TableName: table,
      Item: {
        id: { S: id }, __typename: { S: 'ListenMonth' },
        userId: { S: who.userId }, storyId: { S: who.storyId }, month: { S: who.month },
        sittings: { S: JSON.stringify(next.sittings) },
        totalSeconds: { N: String(next.totalSeconds) },
        version: { N: String((prev?.version ?? 0) + 1) },
        expiresAt: { N: String(monthExpiry(who.month)) },
        createdAt: { S: nowIso }, updatedAt: { S: nowIso },
      },
      ...(prev
        ? { ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': { N: String(prev.version) } } }
        : { ConditionExpression: 'attribute_not_exists(id)' }),
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

export async function readDayUsed(table: string, id: string): Promise<number> {
  const res = await dynamo.send(new GetItemCommand({ TableName: table, Key: { id: { S: id } }, ConsistentRead: true }));
  return Number(res.Item?.seconds?.N ?? 0);
}

export async function addDaySeconds(table: string, id: string, seconds: number, expiresAt: number): Promise<void> {
  if (seconds <= 0) return;
  await dynamo.send(new UpdateItemCommand({
    TableName: table,
    Key: { id: { S: id } },
    UpdateExpression: 'ADD seconds :s SET expiresAt = :e, #t = if_not_exists(#t, :tn)',
    ExpressionAttributeNames: { '#t': '__typename' },
    ExpressionAttributeValues: { ':s': { N: String(seconds) }, ':e': { N: String(expiresAt) }, ':tn': { S: 'ListenDay' } },
  }));
}

// A story that is not live (or does not exist) is not counted. Remembered for 5 minutes per warm function.
const liveCache = new Map<string, { at: number; live: boolean }>();
export async function isLiveStory(table: string, storyId: string, now = Date.now()): Promise<boolean> {
  const hit = liveCache.get(storyId);
  if (hit && now - hit.at < 5 * 60_000) return hit.live;
  const res = await dynamo.send(new GetItemCommand({
    TableName: table, Key: { id: { S: storyId } }, ProjectionExpression: '#l', ExpressionAttributeNames: { '#l': 'live' },
  }));
  const live = res.Item?.live?.S === 'true';
  if (liveCache.size > 5000) liveCache.clear();
  liveCache.set(storyId, { at: now, live });
  return live;
}
