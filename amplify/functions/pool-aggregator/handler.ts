import { DynamoDBClient, BatchGetItemCommand, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { DynamoDBStreamEvent } from 'aws-lambda';
import { chunk, combineDeltas, foldListeners, foldStream, markerId, newQualifiers, parseImage, rowId, windowEndMs, type StreamRecord } from './core';
import { reconcile } from '../pool-activity/store';

// Folds a batch of ListenMonth changes into StoryPoolMonth (one row per story and month: qualified listens and seconds).
// EXACTLY ONCE per chunk: the totals and a "done" marker (PoolApplied) are written in ONE transaction, so a retried batch finds
// its marker and skips. A plain add would count twice on a retry, which is not acceptable for money. See specs section 86.
const dynamo = new DynamoDBClient({});
const POOL_TABLE = process.env.POOL_MONTH_TABLE_NAME!;
const APPLIED_TABLE = process.env.POOL_APPLIED_TABLE_NAME!;
const STORY_TABLE = process.env.STORY_TABLE_NAME!;
const MARKER_LIFETIME_SECONDS = 7 * 24 * 3600;

// Story length decides the qualifying threshold; read once per story per warm function (10 minutes).
const durations = new Map<string, { at: number; seconds: number | null; windowEnd: number | null }>();
async function loadDurations(storyIds: string[], now: number): Promise<void> {
  const need = storyIds.filter(id => { const h = durations.get(id); return !h || now - h.at > 10 * 60_000; });
  for (let i = 0; i < need.length; i += 100) {
    const ids = need.slice(i, i + 100);
    let keys = ids.map(id => ({ id: { S: id } }));
    const found = new Map<string, { seconds: number; windowEnd: number | null }>();
    for (let attempt = 0; attempt < 4 && keys.length; attempt++) {
      const res = await dynamo.send(new BatchGetItemCommand({ RequestItems: { [STORY_TABLE]: { Keys: keys, ProjectionExpression: 'id, #d, liveAt, publishedAt', ExpressionAttributeNames: { '#d': 'duration' } } } }));
      for (const it of res.Responses?.[STORY_TABLE] ?? []) if (it.id?.S) found.set(it.id.S, { seconds: Number(it.duration?.N ?? 0), windowEnd: windowEndMs({ liveAt: it.liveAt?.S, publishedAt: it.publishedAt?.S }) });
      keys = (res.UnprocessedKeys?.[STORY_TABLE]?.Keys ?? []) as typeof keys;
    }
    if (keys.length) throw new Error('could not read story lengths');       // the batch is retried; the markers keep that safe
    for (const id of ids) durations.set(id, { at: now, seconds: found.get(id)?.seconds || null, windowEnd: found.get(id)?.windowEnd ?? null });
  }
  if (durations.size > 20000) durations.clear();
}

export const handler = async (event: DynamoDBStreamEvent) => {
  const now = Date.now();
  const records: StreamRecord[] = [];
  for (const r of event.Records) {
    if (!r.eventID || !r.eventName) continue;
    records.push({
      eventName: r.eventName,
      eventID: r.eventID,
      at: r.dynamodb?.ApproximateCreationDateTime ? r.dynamodb.ApproximateCreationDateTime * 1000 : now,
      oldImage: r.dynamodb?.OldImage ? parseImage(unmarshall(r.dynamodb.OldImage as any)) : null,
      newImage: r.dynamodb?.NewImage ? parseImage(unmarshall(r.dynamodb.NewImage as any)) : null,
    });
  }
  if (!records.length) return;

  await loadDurations([...new Set(records.map(r => r.newImage?.storyId).filter((x): x is string => !!x))], now);
  const deltas = combineDeltas(
    foldStream(records, id => durations.get(id)?.seconds),
    foldListeners(records, id => durations.get(id)?.seconds, id => durations.get(id)?.windowEnd),
  );
  const first = records[0].eventID;
  const chunks = chunk(deltas);
  let applied = 0, skipped = 0;
  for (let i = 0; i < chunks.length; i++) {
    try {
      await dynamo.send(new TransactWriteItemsCommand({
        TransactItems: [
          { Put: {
              TableName: APPLIED_TABLE,
              Item: { id: { S: markerId(first, i) }, expiresAt: { N: String(Math.floor(now / 1000) + MARKER_LIFETIME_SECONDS) }, __typename: { S: 'PoolApplied' } },
              ConditionExpression: 'attribute_not_exists(id)',
          } },
          ...chunks[i].map(d => ({ Update: {
            TableName: POOL_TABLE,
            Key: { id: { S: rowId(d) } },
            UpdateExpression: 'ADD qualified :q, seconds :s, listeners :l, listenersWin :lw SET storyId = :st, #m = :m, #t = if_not_exists(#t, :tn)',
            ExpressionAttributeNames: { '#m': 'month', '#t': '__typename' },
            ExpressionAttributeValues: { ':q': { N: String(d.qualified) }, ':s': { N: String(d.seconds) }, ':l': { N: String(d.listeners ?? 0) }, ':lw': { N: String(d.listenersWin ?? 0) }, ':st': { S: d.storyId }, ':m': { S: d.month }, ':tn': { S: 'StoryPoolMonth' } },
          } })),
        ],
      }));
      applied++;
    } catch (e: any) {
      // The marker already exists: this chunk of this batch was applied before (a retry). Nothing to do.
      if (e?.name === 'TransactionCanceledException' && e?.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') { skipped++; continue; }
      throw e;
    }
  }
  // Someone just qualified: if they already rated, commented or shared this month, that activity counts now. Repeating this is harmless.
  const qualifiers = newQualifiers(records, id => durations.get(id)?.seconds);
  for (const q of qualifiers) await reconcile(q.userId, q.storyId, q.month);
  console.log(`pool-aggregator: ${records.length} records, ${deltas.length} story-months, ${applied} chunks applied, ${skipped} already applied`);
};
