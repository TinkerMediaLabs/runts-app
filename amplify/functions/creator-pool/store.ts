// The real reads and writes for the Creator Pool run (see handler.ts, core.ts, specs section 86).
import { DynamoDBClient, QueryCommand, ScanCommand, GetItemCommand, BatchGetItemCommand, BatchWriteItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import type { PayeeInput, RunRecord, RunResult } from './core';
import type { RunResultV2 } from './core2';
import type { PoolMonthRow, StoryFacts } from './inputs2';
import { payoutId, type PayeeContact, type PayoutRow, type PaymentPlan, type StatementRow } from './payout';

const dynamo = new DynamoDBClient({});
const T = {
  poolMonth: process.env.STORY_POOL_MONTH_TABLE_NAME!,
  listen: process.env.LISTEN_MONTH_TABLE_NAME!,
  story: process.env.STORY_TABLE_NAME!,
  payee: process.env.PAYEE_TABLE_NAME!,
  run: process.env.RUN_TABLE_NAME!,
  line: process.env.LINE_TABLE_NAME!,
  statement: process.env.STATEMENT_TABLE_NAME!,
  payout: process.env.PAYOUT_TABLE_NAME!,
  activity: process.env.POOL_ACTIVITY_TABLE_NAME!,
};
const chunks = <X>(xs: X[], n: number): X[][] => { const o: X[][] = []; for (let i = 0; i < xs.length; i += n) o.push(xs.slice(i, i + n)); return o; };

async function queryAll(input: ConstructorParameters<typeof QueryCommand>[0]): Promise<any[]> {
  const out: any[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new QueryCommand({ ...input, ExclusiveStartKey: key }));
    out.push(...(res.Items ?? []).map(i => unmarshall(i)));
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

async function batchWrite(table: string, requests: any[]): Promise<void> {
  for (const part of chunks(requests, 25)) {
    let pending: any[] = part;
    for (let attempt = 0; attempt < 6 && pending.length; attempt++) {
      const res = await dynamo.send(new BatchWriteItemCommand({ RequestItems: { [table]: pending } }));
      pending = (res.UnprocessedItems?.[table] as any[]) ?? [];
      if (pending.length) await new Promise(r => setTimeout(r, 100 * 2 ** attempt));
    }
    if (pending.length) throw new Error('Could not write every row; run it again.');
  }
}

export async function readRuns(): Promise<RunRecord[]> {
  const out: RunRecord[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new ScanCommand({ TableName: T.run, ExclusiveStartKey: key, ProjectionExpression: '#m, #s', ExpressionAttributeNames: { '#m': 'month', '#s': 'status' } }));
    for (const i of res.Items ?? []) { const u: any = unmarshall(i); out.push({ month: u.month, status: u.status }); }
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

// One row per story that has listening in the month (the running totals kept by pool-aggregator).
export async function readMonthTotals(month: string): Promise<Array<{ storyId: string; qualified: number }>> {
  const rows = await queryAll({
    TableName: T.poolMonth, IndexName: 'byMonth',
    KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
  });
  return rows.map(r => ({ storyId: r.storyId as string, qualified: Math.max(0, Number(r.qualified ?? 0)) }));
}

export async function readStoryPoolFields(ids: string[]): Promise<Record<string, { payeeId: string | null; audioBy: string | null }>> {
  const out: Record<string, { payeeId: string | null; audioBy: string | null }> = {};
  for (const part of chunks(ids, 100)) {
    let keys: any[] = part.map(id => ({ id: { S: id } }));
    for (let attempt = 0; attempt < 5 && keys.length; attempt++) {
      const res = await dynamo.send(new BatchGetItemCommand({ RequestItems: { [T.story]: { Keys: keys, ProjectionExpression: 'id, poolPayeeId, poolAudioBy' } } }));
      for (const i of res.Responses?.[T.story] ?? []) { const u: any = unmarshall(i); out[u.id] = { payeeId: u.poolPayeeId ?? null, audioBy: u.poolAudioBy ?? null }; }
      keys = (res.UnprocessedKeys?.[T.story]?.Keys as any[]) ?? [];
    }
    if (keys.length) throw new Error('Could not read every story; run it again.');
  }
  return out;
}

export async function readPayees(): Promise<PayeeInput[]> {
  const out: PayeeInput[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new ScanCommand({ TableName: T.payee, ExclusiveStartKey: key }));
    for (const i of res.Items ?? []) {
      const u: any = unmarshall(i);
      out.push({ payeeId: u.id, agreementSigned: !!u.agreementSignedAt, taxOnFile: u.taxOnFile === true, payoutReady: u.payoutReady === true });
    }
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

// What rolled forward out of an approved month (held or under the minimum), by payee.
export async function readCarriedOut(month: string): Promise<Record<string, number>> {
  const rows = await queryAll({
    TableName: T.statement, IndexName: 'byMonth',
    KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
  });
  const out: Record<string, number> = {};
  for (const r of rows) if (Number(r.carriedOutCents ?? 0) > 0) out[r.payeeId] = Number(r.carriedOutCents);
  return out;
}

export type RunMeta = { month: string; netRevenueCents: number; poolBp: number; computedAt: string };

// Replaces any earlier draft of the month. The run row says `computing` until every row is written, then `draft`, so a run that
// stopped half way is never mistaken for a finished one (it can simply be run again).
export async function replaceRun(meta: RunMeta, r: RunResult): Promise<void> {
  const now = meta.computedAt;
  const base = (typename: string) => ({ __typename: typename, createdAt: now, updatedAt: now });
  await dynamo.send(new PutItemCommand({ TableName: T.run, Item: marshall({
    id: meta.month, month: meta.month, status: 'computing', netRevenueCents: meta.netRevenueCents, poolBp: meta.poolBp,
    poolCents: r.poolCents, totalUnits: r.totalUnits, runtsKeepsCents: r.runtsKeepsCents, unallocatedCents: r.unallocatedCents,
    storyCount: r.lines.length, payeeCount: r.statements.length, computedAt: now, ...base('PoolRun'),
  }, { removeUndefinedValues: true }) }));

  for (const [table, index] of [[T.line, 'byMonth'], [T.statement, 'byMonth']] as const) {
    const old = await queryAll({ TableName: table, IndexName: index, KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: meta.month } }, ProjectionExpression: 'id' });
    await batchWrite(table, old.map(o => ({ DeleteRequest: { Key: { id: { S: o.id } } } })));
  }
  await batchWrite(T.line, r.lines.map(l => ({ PutRequest: { Item: marshall({
    id: `${meta.month}#${l.storyId}`, month: meta.month, storyId: l.storyId, payeeId: l.payeeId ?? undefined, audioBy: l.audioBy,
    qualified: l.qualified, weightUnits: l.weightUnits, amountCents: l.amountCents, ...base('PoolStoryLine'),
  }, { removeUndefinedValues: true }) } })));
  await batchWrite(T.statement, r.statements.map(s => ({ PutRequest: { Item: marshall({
    id: `${meta.month}#${s.payeeId}`, month: meta.month, payeeId: s.payeeId, earnedCents: s.earnedCents, carriedInCents: s.carriedInCents,
    payableCents: s.payableCents, status: s.status, heldReasons: s.heldReasons, carriedOutCents: s.carriedOutCents, storyIds: s.storyIds,
    ...base('PoolStatement'),
  }, { removeUndefinedValues: true }) } })));

  await dynamo.send(new UpdateItemCommand({
    TableName: T.run, Key: { id: { S: meta.month } },
    UpdateExpression: 'SET #s = :d, updatedAt = :t', ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':d': { S: 'draft' }, ':t': { S: now } },
  }));
}

// Draft -> approved, once. Returns false when the run is not a draft (already approved, or not finished).
export async function approveRun(month: string, by: string, nowIso: string): Promise<boolean> {
  try {
    await dynamo.send(new UpdateItemCommand({
      TableName: T.run, Key: { id: { S: month } },
      UpdateExpression: 'SET #s = :a, approvedAt = :t, approvedBy = :b, updatedAt = :t',
      ConditionExpression: '#s = :d', ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':a': { S: 'approved' }, ':d': { S: 'draft' }, ':t': { S: nowIso }, ':b': { S: by } },
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

// ── audit reads (see audit.ts) ──

// The stored running totals of a month, all fields (readMonthTotals above only needs the qualified count).
export async function readPoolMonthRows(month: string): Promise<Array<{ storyId: string; qualified: number; seconds: number }>> {
  const rows = await queryAll({
    TableName: T.poolMonth, IndexName: 'byMonth',
    KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
  });
  return rows.map(r => ({ storyId: r.storyId as string, qualified: Number(r.qualified ?? 0), seconds: Number(r.seconds ?? 0) }));
}

// Story lengths in seconds (the qualifying length depends on them). Unknown or deleted stories come back as null.
export async function readStoryDurations(ids: string[]): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  for (const id of ids) out[id] = null;
  for (const part of chunks(ids, 100)) {
    let keys: any[] = part.map(id => ({ id: { S: id } }));
    for (let attempt = 0; attempt < 5 && keys.length; attempt++) {
      const res = await dynamo.send(new BatchGetItemCommand({ RequestItems: { [T.story]: { Keys: keys, ProjectionExpression: 'id, #d', ExpressionAttributeNames: { '#d': 'duration' } } } }));
      for (const i of res.Responses?.[T.story] ?? []) { const u: any = unmarshall(i); out[u.id] = Number(u.duration ?? 0) || null; }
      keys = (res.UnprocessedKeys?.[T.story]?.Keys as any[]) ?? [];
    }
    if (keys.length) throw new Error('Could not read every story length; run the check again.');
  }
  return out;
}

export const AUDIT_SEGMENTS = 8;

// Reads every raw ListenMonth row of the month with parallel segmented scans and hands each page to `onItems`.
// Throws (so nothing half-finished is ever reported as a result) if `deadline` (epoch ms) passes first.
export async function scanListenMonth(month: string, deadline: number, onItems: (items: any[]) => Promise<void>): Promise<void> {
  await Promise.all(Array.from({ length: AUDIT_SEGMENTS }, async (_, segment) => {
    let key: any;
    do {
      if (Date.now() > deadline) throw new Error('The raw listening table is too large to check on demand now. Use a table export for this month instead.');
      const res = await dynamo.send(new ScanCommand({
        TableName: T.listen, Segment: segment, TotalSegments: AUDIT_SEGMENTS, ExclusiveStartKey: key,
        FilterExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
        ProjectionExpression: 'id, storyId, #m, sittings, totalSeconds',
      }));
      await onItems((res.Items ?? []).map(i => unmarshall(i)));
      key = res.LastEvaluatedKey;
    } while (key);
  }));
}

// ── payouts (see payout.ts and specs section 89) ──

export async function readStatementsOfMonths(months: string[]): Promise<StatementRow[]> {
  const out: StatementRow[] = [];
  for (const month of months) {
    const rows = await queryAll({
      TableName: T.statement, IndexName: 'byMonth',
      KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
    });
    for (const r of rows) out.push({ month: r.month, payeeId: r.payeeId, payableCents: Number(r.payableCents ?? 0), status: String(r.status ?? '') });
  }
  return out;
}

export async function readStatement(month: string, payeeId: string): Promise<StatementRow | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.statement, Key: { id: { S: payoutId(month, payeeId) } } }));
  if (!res.Item) return null;
  const r: any = unmarshall(res.Item);
  return { month: r.month, payeeId: r.payeeId, payableCents: Number(r.payableCents ?? 0), status: String(r.status ?? '') };
}

const toContact = (r: any): PayeeContact => ({ payeeId: r.id, name: r.name ?? r.id, email: r.email ?? null, ready: !!r.agreementSignedAt && !!r.taxOnFile && !!r.payoutReady });

export async function readPayeeContacts(): Promise<PayeeContact[]> {
  const out: PayeeContact[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new ScanCommand({ TableName: T.payee, ExclusiveStartKey: key }));
    for (const i of res.Items ?? []) out.push(toContact(unmarshall(i)));
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

export async function readPayeeContact(payeeId: string): Promise<PayeeContact | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.payee, Key: { id: { S: payeeId } } }));
  return res.Item ? toContact(unmarshall(res.Item)) : null;
}

const toPayout = (r: any): PayoutRow => ({
  month: r.month, payeeId: r.payeeId, amountCents: Number(r.amountCents ?? 0), method: r.method, reference: r.reference ?? null, paidOn: r.paidOn,
  recordedAt: r.recordedAt, recordedBy: r.recordedBy ?? null, voidedAt: r.voidedAt ?? null, voidedBy: r.voidedBy ?? null, voidReason: r.voidReason ?? null,
});

// The table holds one small row per payment made (tens to a few thousand over the years), so it is read in full.
export async function readPayouts(): Promise<PayoutRow[]> {
  const out: PayoutRow[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new ScanCommand({ TableName: T.payout, ExclusiveStartKey: key }));
    for (const i of res.Items ?? []) out.push(toPayout(unmarshall(i)));
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

export async function readPayout(month: string, payeeId: string): Promise<PayoutRow | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.payout, Key: { id: { S: payoutId(month, payeeId) } } }));
  return res.Item ? toPayout(unmarshall(res.Item)) : null;
}

// Records a payment. Succeeds only when there is no payment for the statement yet, or the earlier one was voided (that voided
// record is kept in `history`). Returns false when someone else recorded it first, so a double click can never pay twice.
export async function writePayout(plan: Extract<PaymentPlan, { ok: true }>, by: string, nowIso: string, previous: PayoutRow | null): Promise<boolean> {
  const history = previous?.voidedAt ? [JSON.stringify(previous)] : [];
  try {
    await dynamo.send(new PutItemCommand({
      TableName: T.payout,
      Item: marshall({
        id: payoutId(plan.month, plan.payeeId), month: plan.month, payeeId: plan.payeeId, amountCents: plan.amountCents, method: plan.method,
        reference: plan.reference ?? undefined, paidOn: plan.paidOn, recordedAt: nowIso, recordedBy: by,
        history: history.length ? history : undefined, __typename: 'Payout', createdAt: nowIso, updatedAt: nowIso,
      }, { removeUndefinedValues: true }),
      ConditionExpression: 'attribute_not_exists(id) OR attribute_exists(voidedAt)',
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

export async function voidPayoutRow(month: string, payeeId: string, by: string, nowIso: string, reason: string): Promise<boolean> {
  try {
    await dynamo.send(new UpdateItemCommand({
      TableName: T.payout, Key: { id: { S: payoutId(month, payeeId) } },
      UpdateExpression: 'SET voidedAt = :t, voidedBy = :b, voidReason = :r, updatedAt = :t',
      ConditionExpression: 'attribute_exists(id) AND attribute_not_exists(voidedAt)',
      ExpressionAttributeValues: { ':t': { S: nowIso }, ':b': { S: by }, ':r': { S: reason } },
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

// ── formula v2 (see core2.ts, inputs2.ts and specs section 102h) ──

// Every stored counter of every story that has a row in the month.
export async function readPoolMonthCounters(month: string): Promise<PoolMonthRow[]> {
  const rows = await queryAll({
    TableName: T.poolMonth, IndexName: 'byMonth',
    KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
  });
  return rows.map(r => ({ ...r, storyId: r.storyId as string }));
}

// What the calculation needs to know about each story: who is paid, how long it is, when it went live.
export async function readStoryFactsV2(ids: string[]): Promise<Record<string, StoryFacts>> {
  const out: Record<string, StoryFacts> = {};
  for (const part of chunks(ids, 100)) {
    let keys: any[] = part.map(id => ({ id: { S: id } }));
    for (let attempt = 0; attempt < 5 && keys.length; attempt++) {
      const res = await dynamo.send(new BatchGetItemCommand({ RequestItems: { [T.story]: { Keys: keys, ProjectionExpression: 'id, poolPayeeId, #d, liveAt, publishedAt', ExpressionAttributeNames: { '#d': 'duration' } } } }));
      for (const i of res.Responses?.[T.story] ?? []) {
        const u: any = unmarshall(i);
        out[u.id] = { payeeId: u.poolPayeeId ?? null, durationSeconds: Number(u.duration ?? 0) || null, liveAt: u.liveAt ?? null, publishedAt: u.publishedAt ?? null };
      }
      keys = (res.UnprocessedKeys?.[T.story]?.Keys as any[]) ?? [];
    }
    if (keys.length) throw new Error('Could not read every story; run it again.');
  }
  return out;
}

export type RunMetaV2 = { month: string; netRevenueCents: number; computedAt: string };

// Same shape as replaceRun: the run says `computing` until every row is written. New attributes only (no index changes), so existing
// v1 runs and their rows are untouched.
export async function replaceRunV2(meta: RunMetaV2, r: RunResultV2): Promise<void> {
  const now = meta.computedAt;
  const base = (typename: string) => ({ __typename: typename, createdAt: now, updatedAt: now });
  await dynamo.send(new PutItemCommand({ TableName: T.run, Item: marshall({
    id: meta.month, month: meta.month, status: 'computing', formulaVersion: 2, paramsJson: JSON.stringify(r.params),
    netRevenueCents: meta.netRevenueCents, poolBp: r.params.poolBp, poolCents: r.poolCents,
    newStoryPoolCents: r.newStoryPoolCents, bonusPoolCents: r.bonusPoolCents, listeningBaseCents: r.listeningBaseCents,
    newStoryPaidCents: r.newStoryPaidCents, bonusPaidCents: r.bonusPaidCents, listeningCents: r.listeningCents,
    unspentNewCents: r.unspentNewCents, unspentBonusCents: r.unspentBonusCents, bandsJson: JSON.stringify(r.bands),
    runtsKeepsCents: r.runtsKeepsCents, unallocatedCents: r.unallocatedCents,
    storyCount: r.lines.length, payeeCount: r.statements.length, computedAt: now, ...base('PoolRun'),
  }, { removeUndefinedValues: true }) }));

  for (const [table, index] of [[T.line, 'byMonth'], [T.statement, 'byMonth']] as const) {
    const old = await queryAll({ TableName: table, IndexName: index, KeyConditionExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: meta.month } }, ProjectionExpression: 'id' });
    await batchWrite(table, old.map(o => ({ DeleteRequest: { Key: { id: { S: o.id } } } })));
  }
  await batchWrite(T.line, r.lines.map(l => ({ PutRequest: { Item: marshall({
    id: `${meta.month}#${l.storyId}`, month: meta.month, storyId: l.storyId, payeeId: l.payeeId ?? undefined, amountCents: l.amountCents,
    band: l.band, listeners: l.listeners, ratingsN: l.ratingsN, ratingsSum: l.ratingsSum, commenters: l.commenters, sharers: l.sharers,
    pointsMicro: l.pointsMicro, windowEndsThisMonth: l.windowEndsThisMonth, windowListeners: l.windowListeners, windowRatingsN: l.windowRatingsN,
    windowRatingsSum: l.windowRatingsSum, windowComments: l.windowComments, windowShares: l.windowShares,
    newStoryCents: l.newStoryCents, bonusCents: l.bonusCents, bonusPlace: l.bonusPlace, listeningCents: l.listeningCents, ...base('PoolStoryLine'),
  }, { removeUndefinedValues: true }) } })));
  await batchWrite(T.statement, r.statements.map(s => ({ PutRequest: { Item: marshall({
    id: `${meta.month}#${s.payeeId}`, month: meta.month, payeeId: s.payeeId, earnedCents: s.earnedCents, carriedInCents: s.carriedInCents,
    payableCents: s.payableCents, status: s.status, heldReasons: s.heldReasons, carriedOutCents: s.carriedOutCents, storyIds: s.storyIds,
    ...base('PoolStatement'),
  }, { removeUndefinedValues: true }) } })));

  await dynamo.send(new UpdateItemCommand({
    TableName: T.run, Key: { id: { S: meta.month } },
    UpdateExpression: 'SET #s = :d, updatedAt = :t', ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':d': { S: 'draft' }, ':t': { S: now } },
  }));
}

// Every person's activity row for the month (rating, comment ids, share and the ledger of what was counted). Read by a filtered scan:
// the table is small (one row per person who rated, commented or shared) and this only runs for the audit.
export async function readActivityMonth(month: string, deadline: number): Promise<any[]> {
  const out: any[] = [];
  let key: any;
  do {
    if (Date.now() > deadline) throw new Error('The activity table is too large to check on demand now. Use a table export for this month instead.');
    const res = await dynamo.send(new ScanCommand({
      TableName: T.activity, ExclusiveStartKey: key, FilterExpression: '#m = :m', ExpressionAttributeNames: { '#m': 'month' }, ExpressionAttributeValues: { ':m': { S: month } },
    }));
    for (const i of res.Items ?? []) {
      const u: any = unmarshall(i);
      out.push({ id: u.id, storyId: u.storyId, rating: u.rating ?? null, ratedAt: u.ratedAt, commentIds: u.commentIds ? [...u.commentIds] : [], commentedAt: u.commentedAt, shared: u.shared ?? null, sharedAt: u.sharedAt, counted: u.counted ?? null });
    }
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}
