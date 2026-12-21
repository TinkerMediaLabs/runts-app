// The real reads for the creator portal (see handler.ts, core.ts, specs section 88). Everything is read by key or by the payee's own
// index, so the cost depends on how many stories THIS creator has, never on the size of the tables.
import { DynamoDBClient, GetItemCommand, QueryCommand, ScanCommand, BatchGetItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { CurrentRow, LineRow, PayeeRow, PayoutRow, StatementRow } from './core';

const dynamo = new DynamoDBClient({});
const T = {
  login: process.env.CREATOR_LOGIN_TABLE_NAME!,
  payee: process.env.PAYEE_TABLE_NAME!,
  payeeStory: process.env.PAYEE_STORY_TABLE_NAME!,
  run: process.env.RUN_TABLE_NAME!,
  statement: process.env.STATEMENT_TABLE_NAME!,
  line: process.env.LINE_TABLE_NAME!,
  story: process.env.STORY_TABLE_NAME!,
  poolMonth: process.env.STORY_POOL_MONTH_TABLE_NAME!,
  payout: process.env.PAYOUT_TABLE_NAME!,
};
const chunks = <X>(xs: X[], n: number): X[][] => { const o: X[][] = []; for (let i = 0; i < xs.length; i += n) o.push(xs.slice(i, i + n)); return o; };

async function batchGet(table: string, ids: string[], projection: string, names?: Record<string, string>): Promise<any[]> {
  const out: any[] = [];
  await Promise.all(chunks([...new Set(ids)], 100).map(async part => {
    let keys: any[] = part.map(id => ({ id: { S: id } }));
    for (let attempt = 0; attempt < 5 && keys.length; attempt++) {
      const res = await dynamo.send(new BatchGetItemCommand({ RequestItems: { [table]: { Keys: keys, ProjectionExpression: projection, ...(names ? { ExpressionAttributeNames: names } : {}) } } }));
      for (const i of res.Responses?.[table] ?? []) out.push(unmarshall(i));
      keys = (res.UnprocessedKeys?.[table]?.Keys as any[]) ?? [];
    }
    if (keys.length) throw new Error('Could not read everything; try again.');
  }));
  return out;
}

export async function payeeIdOfLogin(sub: string): Promise<string | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.login, Key: { id: { S: sub } } }));
  return res.Item?.payeeId?.S ?? null;
}

export async function readPayee(payeeId: string): Promise<PayeeRow | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.payee, Key: { id: { S: payeeId } } }));
  if (!res.Item) return null;
  const u: any = unmarshall(res.Item);
  return { id: payeeId, name: u.name ?? '', agreementSignedAt: u.agreementSignedAt ?? null, taxOnFile: u.taxOnFile === true, payoutReady: u.payoutReady === true };
}

export async function approvedMonths(): Promise<Set<string>> {
  const out = new Set<string>();
  let key: any;
  do {
    const res = await dynamo.send(new ScanCommand({
      TableName: T.run, ExclusiveStartKey: key, FilterExpression: '#s = :a', ProjectionExpression: '#m',
      ExpressionAttributeNames: { '#s': 'status', '#m': 'month' }, ExpressionAttributeValues: { ':a': { S: 'approved' } },
    }));
    for (const i of res.Items ?? []) if (i.month?.S) out.add(i.month.S);
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

export async function readStatements(payeeId: string): Promise<StatementRow[]> {
  const out: StatementRow[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new QueryCommand({
      TableName: T.statement, IndexName: 'byPayee', KeyConditionExpression: 'payeeId = :p',
      ExpressionAttributeValues: { ':p': { S: payeeId } }, ScanIndexForward: false, ExclusiveStartKey: key,
    }));
    for (const i of res.Items ?? []) {
      const u: any = unmarshall(i);
      out.push({ month: u.month, earnedCents: u.earnedCents, carriedInCents: u.carriedInCents, payableCents: u.payableCents, carriedOutCents: u.carriedOutCents, status: u.status, heldReasons: u.heldReasons ?? [], storyIds: u.storyIds ?? [] });
    }
    key = res.LastEvaluatedKey;
  } while (key && out.length < 240);
  return out;
}

export async function readLines(pairs: Array<{ month: string; storyId: string }>): Promise<LineRow[]> {
  const rows = await batchGet(T.line, pairs.map(p => `${p.month}#${p.storyId}`), '#m, storyId, qualified, amountCents, audioBy, band, listeners, ratingsN, ratingsSum, commenters, sharers, pointsMicro, newStoryCents, bonusCents, bonusPlace, listeningCents', { '#m': 'month' });
  return rows.map(u => ({ month: u.month, storyId: u.storyId, qualified: u.qualified, amountCents: u.amountCents, audioBy: u.audioBy ?? null,
    band: u.band ?? null, listeners: u.listeners, ratingsN: u.ratingsN, ratingsSum: u.ratingsSum, commenters: u.commenters, sharers: u.sharers, pointsMicro: u.pointsMicro,
    newStoryCents: u.newStoryCents, bonusCents: u.bonusCents, bonusPlace: u.bonusPlace, listeningCents: u.listeningCents }));
}

export async function readTitles(storyIds: string[]): Promise<{ titles: Record<string, string>; goLive: Record<string, string | null> }> {
  const rows = await batchGet(T.story, storyIds, 'id, title, liveAt, publishedAt');
  return {
    titles: Object.fromEntries(rows.map(u => [u.id, u.title ?? 'A story'])),
    goLive: Object.fromEntries(rows.map(u => [u.id, u.liveAt || u.publishedAt || null])),
  };
}

export async function payeeStoryIds(payeeId: string, max = 400): Promise<string[]> {
  const out: string[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new QueryCommand({
      TableName: T.payeeStory, IndexName: 'byPayee', KeyConditionExpression: 'payeeId = :p',
      ExpressionAttributeValues: { ':p': { S: payeeId } }, ProjectionExpression: 'storyId', ExclusiveStartKey: key,
    }));
    for (const i of res.Items ?? []) if (i.storyId?.S) out.push(i.storyId.S);
    key = res.LastEvaluatedKey;
  } while (key && out.length < max);
  return out.slice(0, max);
}

export async function readCurrent(storyIds: string[], month: string): Promise<CurrentRow[]> {
  const rows = await batchGet(T.poolMonth, storyIds.map(id => `${id}#${month}`), 'storyId, qualified, seconds, listeners, listenersWin, ratingsN, ratingsSum, ratingsSumWin, commenters, commentersWin, sharers, sharersWin');
  return rows.map(u => ({
    storyId: u.storyId, qualified: Number(u.qualified ?? 0), seconds: Number(u.seconds ?? 0), listeners: Number(u.listeners ?? 0), listenersWin: Number(u.listenersWin ?? 0),
    ratingsN: Number(u.ratingsN ?? 0), ratingsSum: Number(u.ratingsSum ?? 0), ratingsSumWin: Number(u.ratingsSumWin ?? 0),
    commenters: Number(u.commenters ?? 0), commentersWin: Number(u.commentersWin ?? 0), sharers: Number(u.sharers ?? 0), sharersWin: Number(u.sharersWin ?? 0),
  }));
}

// The payments recorded for this payee, by the payee's own index (a creator has at most one per month).
export async function readPayouts(payeeId: string): Promise<PayoutRow[]> {
  const out: PayoutRow[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new QueryCommand({
      TableName: T.payout, IndexName: 'byPayee', KeyConditionExpression: 'payeeId = :p',
      ExpressionAttributeValues: { ':p': { S: payeeId } }, ExclusiveStartKey: key,
    }));
    for (const i of res.Items ?? []) { const u: any = unmarshall(i); out.push({ month: u.month, amountCents: u.amountCents, method: u.method, paidOn: u.paidOn, voidedAt: u.voidedAt ?? null }); }
    key = res.LastEvaluatedKey;
  } while (key && out.length < 400);
  return out;
}
