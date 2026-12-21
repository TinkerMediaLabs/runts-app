import { DynamoDBClient, GetItemCommand, UpdateItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { activityId, contribution, isQualified, ledgerDelta, isZeroDelta, parseCounted, sameCounted, type ActivityChange } from './core';
import { windowEndMs } from '../pool-aggregator/core';

// Reads and writes for Creator Pool v2 activity (see core.ts and specs 102e).
const db = new DynamoDBClient({});
const T = () => ({
  activity: process.env.POOL_ACTIVITY_TABLE_NAME!,
  pool: process.env.POOL_MONTH_TABLE_NAME!,
  listen: process.env.LISTEN_MONTH_TABLE_NAME!,
  story: process.env.STORY_TABLE_NAME!,
});

/** Record one change on the person's row for that month. Safe to repeat: every write is "set to" or a set add/remove. */
export async function applyChange(c: ActivityChange): Promise<void> {
  const t = T();
  const Key = { id: { S: activityId(c.userId, c.storyId, c.month) } };
  const common = 'userId = :u, storyId = :s, #m = :m, #t = if_not_exists(#t, :tn)';
  const names: Record<string, string> = { '#m': 'month', '#t': '__typename' };
  const vals: Record<string, any> = { ':u': { S: c.userId }, ':s': { S: c.storyId }, ':m': { S: c.month }, ':tn': { S: 'PoolActivityMonth' } };
  if (c.kind === 'rating') {
    await db.send(new UpdateItemCommand({
      TableName: t.activity, Key,
      UpdateExpression: `SET ${common}, rating = :r, ratedAt = if_not_exists(ratedAt, :at)`,
      ExpressionAttributeNames: names, ExpressionAttributeValues: { ...vals, ':r': { N: String(c.rating) }, ':at': { S: c.at } },
    }));
  } else if (c.op === 'add') {
    await db.send(new UpdateItemCommand({
      TableName: t.activity, Key,
      UpdateExpression: `SET ${common}, commentedAt = if_not_exists(commentedAt, :at) ADD commentIds :c`,
      ExpressionAttributeNames: names, ExpressionAttributeValues: { ...vals, ':c': { SS: [c.commentId] }, ':at': { S: c.at } },
    }));
  } else {
    // Remove only if the row exists (a hide before any add would otherwise create an empty row).
    try {
      await db.send(new UpdateItemCommand({
        TableName: t.activity, Key, ConditionExpression: 'attribute_exists(id)',
        UpdateExpression: 'DELETE commentIds :c',
        ExpressionAttributeValues: { ':c': { SS: [c.commentId] } },
      }));
    } catch (e: any) { if (e?.name !== 'ConditionalCheckFailedException') throw e; }
  }
}

/** Record a share (one per person, story and month). True when this is the first share of the month (so the totals need a look). */
export async function applyShare(userId: string, storyId: string, month: string, atIso: string): Promise<boolean> {
  const t = T();
  const res = await db.send(new UpdateItemCommand({
    TableName: t.activity, Key: { id: { S: activityId(userId, storyId, month) } },
    UpdateExpression: 'SET userId = :u, storyId = :s, #m = :m, #t = if_not_exists(#t, :tn), #sh = :one, sharedAt = if_not_exists(sharedAt, :at)',
    ExpressionAttributeNames: { '#m': 'month', '#t': '__typename', '#sh': 'shared' },
    ExpressionAttributeValues: { ':u': { S: userId }, ':s': { S: storyId }, ':m': { S: month }, ':tn': { S: 'PoolActivityMonth' }, ':one': { N: '1' }, ':at': { S: atIso } },
    ReturnValues: 'UPDATED_OLD',
  }));
  return !res.Attributes?.shared;
}

/** Bring the totals in line with what this row should contribute. Exactly once: the ledger and the totals change in one
 *  transaction that only goes through if the ledger is still what was read; otherwise read again and retry. */
export async function reconcile(userId: string, storyId: string, month: string): Promise<'none' | 'counted' | 'unchanged'> {
  const t = T();
  const id = activityId(userId, storyId, month);
  for (let attempt = 0; attempt < 6; attempt++) {
    const [act, listen, story] = await Promise.all([
      db.send(new GetItemCommand({ TableName: t.activity, Key: { id: { S: id } }, ConsistentRead: true })),
      db.send(new GetItemCommand({ TableName: t.listen, Key: { id: { S: id } }, ConsistentRead: true })),
      db.send(new GetItemCommand({ TableName: t.story, Key: { id: { S: storyId } }, ProjectionExpression: '#d, liveAt, publishedAt', ExpressionAttributeNames: { '#d': 'duration' } })),
    ]);
    if (!act.Item) return 'none';
    let sittings: Record<string, number> = {};
    try { sittings = JSON.parse(listen.Item?.sittings?.S ?? '{}'); } catch { sittings = {}; }
    const qualified = isQualified(sittings, Number(story.Item?.duration?.N ?? 0) || null);
    const windowEnd = windowEndMs({ liveAt: story.Item?.liveAt?.S, publishedAt: story.Item?.publishedAt?.S });
    const a = act.Item;
    const next = contribution({
      rating: a.rating?.N ? Number(a.rating.N) : null, ratedAt: a.ratedAt?.S,
      commentIds: a.commentIds?.SS ?? [], commentedAt: a.commentedAt?.S,
      shared: a.shared?.N ? Number(a.shared.N) : null, sharedAt: a.sharedAt?.S,
    }, qualified, windowEnd);
    const hadLedger = !!a.counted?.S;
    const prev = parseCounted(a.counted?.S);
    if (sameCounted(prev, next) && hadLedger) return 'unchanged';
    const d = ledgerDelta(prev, next);
    const items: any[] = [{
      Update: {
        TableName: t.activity, Key: { id: { S: id } },
        UpdateExpression: 'SET counted = :new',
        ConditionExpression: hadLedger ? 'counted = :old' : 'attribute_not_exists(counted)',
        ExpressionAttributeValues: { ':new': { S: JSON.stringify(next) }, ...(hadLedger ? { ':old': { S: a.counted!.S! } } : {}) },
      },
    }];
    if (!isZeroDelta(d)) {
      items.push({
        Update: {
          TableName: t.pool, Key: { id: { S: `${storyId}#${month}` } },
          UpdateExpression: 'ADD ratingsN :a, ratingsSum :b, ratingsNWin :c, ratingsSumWin :d, commenters :e, commentersWin :f, sharers :g, sharersWin :h SET storyId = :st, #m = :m, #t = if_not_exists(#t, :tn)',
          ExpressionAttributeNames: { '#m': 'month', '#t': '__typename' },
          ExpressionAttributeValues: {
            ':a': { N: String(d.ratingsN) }, ':b': { N: String(d.ratingsSum) }, ':c': { N: String(d.ratingsNWin) }, ':d': { N: String(d.ratingsSumWin) },
            ':e': { N: String(d.commenters) }, ':f': { N: String(d.commentersWin) }, ':g': { N: String(d.sharers) }, ':h': { N: String(d.sharersWin) },
            ':st': { S: storyId }, ':m': { S: month }, ':tn': { S: 'StoryPoolMonth' },
          },
        },
      });
    }
    try {
      await db.send(new TransactWriteItemsCommand({ TransactItems: items }));
      return 'counted';
    } catch (e: any) {
      if (e?.name === 'TransactionCanceledException' && e?.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') continue;   // someone else just changed it: read again
      throw e;
    }
  }
  throw new Error('pool activity could not be reconciled (too many conflicts)');
}
