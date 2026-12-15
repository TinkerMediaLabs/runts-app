// The real reads and writes for the free story rule: the FreeStory table (one row per person, id = their user id)
// and the AppSetting row 'freeStoryIntervalDays'. Used by audio-links and by the free-story function.
import { DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { DEFAULT_INTERVAL_DAYS, parseIntervalDays, type FreeRecord } from './core';

const dynamo = new DynamoDBClient({});

export async function readFreeRecord(table: string, userId: string): Promise<FreeRecord> {
  const res = await dynamo.send(new GetItemCommand({ TableName: table, Key: { id: { S: userId } }, ConsistentRead: true }));
  return res.Item ? (unmarshall(res.Item) as FreeRecord) : null;
}

// Conditional on the stored row still being `prev` (same startedAt, or no row), so a double tap or two phones cannot both win.
export async function writeFreeRecord(table: string, userId: string, next: NonNullable<FreeRecord>, prev: FreeRecord): Promise<boolean> {
  const hadRow = prev != null;
  try {
    await dynamo.send(new PutItemCommand({
      TableName: table,
      Item: marshall({ id: userId, ...next }, { removeUndefinedValues: true }),
      ConditionExpression: hadRow ? 'attribute_exists(id) AND (startedAt = :prev OR attribute_not_exists(startedAt))' : 'attribute_not_exists(id)',
      ...(hadRow ? { ExpressionAttributeValues: { ':prev': { N: String(prev!.startedAt ?? 0) } } } : {}),
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

// The interval is read at most once a minute per warm function, so a CMS change applies within a minute.
let cached: { at: number; days: number } | null = null;
export async function readIntervalDays(settingTable: string | undefined, now = Date.now()): Promise<number> {
  if (!settingTable) return DEFAULT_INTERVAL_DAYS;
  if (cached && now - cached.at < 60_000) return cached.days;
  const res = await dynamo.send(new GetItemCommand({ TableName: settingTable, Key: { id: { S: 'freeStoryIntervalDays' } } }));
  const days = parseIntervalDays(res.Item?.value?.S);
  cached = { at: now, days };
  return days;
}

// The CMS switch for the whole feature: 'on' means every story is Premium except each person's free story. Anything else keeps
// the old per-story Premium flags, so the new rule can be switched off without a release.
let modeCache: { at: number; on: boolean } | null = null;
export async function readFreeStoryMode(settingTable: string | undefined, now = Date.now()): Promise<boolean> {
  if (!settingTable) return false;
  if (modeCache && now - modeCache.at < 60_000) return modeCache.on;
  const res = await dynamo.send(new GetItemCommand({ TableName: settingTable, Key: { id: { S: 'freeStoryMode' } } }));
  const on = res.Item?.value?.S === 'on';
  modeCache = { at: now, on };
  return on;
}
