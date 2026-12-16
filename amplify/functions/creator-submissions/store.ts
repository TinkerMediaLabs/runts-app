// The real reads and writes for creator-submissions (see handler.ts, core.ts, specs section 93). Raw DynamoDB, like creator-admin:
// the two Submission tables are written only here and by creator-admin, never by the app or the CMS directly.
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand, BatchGetItemCommand, DeleteItemCommand, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import type { Status } from './core';

const dynamo = new DynamoDBClient({});
const T = {
  submission: process.env.SUBMISSION_TABLE_NAME!,
  event: process.env.SUBMISSION_EVENT_TABLE_NAME!,
  login: process.env.CREATOR_LOGIN_TABLE_NAME!,
  payee: process.env.PAYEE_TABLE_NAME!,
  story: process.env.STORY_TABLE_NAME!,
};
const m = (o: Record<string, unknown>) => marshall(o, { removeUndefinedValues: true });

export type SubmissionRow = {
  id: string; payeeId: string; status: Status; title?: string; summary?: string; format?: string; pov?: string; genre?: string; secondaryGenre?: string; mood?: string; tone?: string; setting?: string; tags?: string[];
  universe?: string; contentWarnings?: string[]; isErotic?: boolean; aiDisclosure?: string; rightsConfirmed?: boolean; rightsConfirmedAt?: string;
  termsVersion?: string; authorNote?: string; version?: number; textKey?: string; words?: number; originalKey?: string; originalKind?: string;
  coverKey?: string; storyId?: string; createdIso: string; submittedAt?: string;
};
export type EventRow = { id: string; submissionId: string; at: string; actor: string; kind: string; fromStatus?: string; toStatus?: string; note?: string; version?: number };
export type NewEvent = Omit<EventRow, 'id' | 'submissionId'>;

export async function payeeIdOfLogin(sub: string): Promise<string | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.login, Key: { id: { S: sub } } }));
  return res.Item?.payeeId?.S ?? null;
}
export async function readPayee(payeeId: string): Promise<{ id: string; agreementSignedAt: string | null } | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.payee, Key: { id: { S: payeeId } }, ProjectionExpression: 'id, agreementSignedAt' }));
  if (!res.Item) return null;
  return { id: payeeId, agreementSignedAt: res.Item.agreementSignedAt?.S ?? null };
}

export async function getSubmission(id: string): Promise<SubmissionRow | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.submission, Key: { id: { S: id } }, ConsistentRead: true }));
  return res.Item ? (unmarshall(res.Item) as SubmissionRow) : null;
}
// All of one creator's submissions through the byPayee index (a creator has a handful, never thousands).
export async function listSubmissions(payeeId: string): Promise<SubmissionRow[]> {
  const out: SubmissionRow[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new QueryCommand({
      TableName: T.submission, IndexName: 'byPayee', KeyConditionExpression: 'payeeId = :p', ExpressionAttributeValues: { ':p': { S: payeeId } },
      ScanIndexForward: false, ExclusiveStartKey: key,
    }));
    for (const i of res.Items ?? []) out.push(unmarshall(i) as SubmissionRow);
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}
export async function listEvents(submissionId: string): Promise<EventRow[]> {
  const out: EventRow[] = [];
  let key: any;
  do {
    const res = await dynamo.send(new QueryCommand({
      TableName: T.event, IndexName: 'bySubmission', KeyConditionExpression: 'submissionId = :s', ExpressionAttributeValues: { ':s': { S: submissionId } }, ExclusiveStartKey: key,
    }));
    for (const i of res.Items ?? []) out.push(unmarshall(i) as EventRow);
    key = res.LastEvaluatedKey;
  } while (key);
  return out;
}

// Which of these stories are live (for the "Live" step of a submission that is in production).
export async function liveStories(storyIds: string[]): Promise<Set<string>> {
  const live = new Set<string>();
  const ids = [...new Set(storyIds)].slice(0, 100);
  if (!ids.length) return live;
  const res = await dynamo.send(new BatchGetItemCommand({
    RequestItems: { [T.story]: { Keys: ids.map(id => ({ id: { S: id } })), ProjectionExpression: 'id, #l', ExpressionAttributeNames: { '#l': 'live' } } },
  }));
  for (const i of res.Responses?.[T.story] ?? []) if (i.live?.S === 'true' && i.id?.S) live.add(i.id.S);
  return live;
}

// A new draft. Refuses if the id somehow exists.
export async function createSubmission(row: SubmissionRow, nowIso: string): Promise<boolean> {
  try {
    await dynamo.send(new TransactWriteItemsCommand({
      TransactItems: [{ Put: { TableName: T.submission, Item: m({ __typename: 'Submission', createdAt: nowIso, updatedAt: nowIso, ...row }), ConditionExpression: 'attribute_not_exists(id)' } }],
    }));
    return true;
  } catch (e) {
    if (e instanceof TransactionCanceledException) return false;
    throw e;
  }
}

// Change a submission only if it is still in the state that was read (status and text version), and in the same transaction add the
// history event if there is one. Two taps, or a CMS action at the same moment, cannot both win. A null in `patch` removes the field.
export async function updateSubmission(
  id: string, expected: { status: Status; version: number },
  patch: Record<string, unknown>, nowIso: string, event?: NewEvent & { eventId: string },
): Promise<boolean> {
  const sets = ['updatedAt = :now'];
  const removes: string[] = [];
  const names: Record<string, string> = { '#st': 'status' };
  const values: Record<string, any> = { ':now': { S: nowIso }, ':cs': { S: expected.status }, ':cv': { N: String(expected.version) } };
  let n = 0;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const nk = `#f${n}`;
    names[nk] = k;
    if (v === null) removes.push(nk);
    else { sets.push(`${nk} = :v${n}`); values[`:v${n}`] = marshall({ x: v })['x']; }
    n++;
  }
  const expr = `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`;
  const items: any[] = [{
    Update: {
      TableName: T.submission, Key: { id: { S: id } }, UpdateExpression: expr,
      ConditionExpression: 'attribute_exists(id) AND #st = :cs AND version = :cv',
      ExpressionAttributeNames: names, ExpressionAttributeValues: values,
    },
  }];
  if (event) {
    const { eventId, ...rest } = event;
    items.push({ Put: { TableName: T.event, Item: m({ __typename: 'SubmissionEvent', createdAt: nowIso, updatedAt: nowIso, id: eventId, submissionId: id, ...rest }), ConditionExpression: 'attribute_not_exists(id)' } });
  }
  try {
    await dynamo.send(new TransactWriteItemsCommand({ TransactItems: items }));
    return true;
  } catch (e) {
    if (e instanceof TransactionCanceledException) return false;
    throw e;
  }
}

// Delete a draft that was never submitted (the condition re-checks status and owner at delete time).
export async function deleteDraft(id: string, payeeId: string): Promise<boolean> {
  try {
    await dynamo.send(new DeleteItemCommand({
      TableName: T.submission, Key: { id: { S: id } },
      ConditionExpression: '#st = :d AND payeeId = :p', ExpressionAttributeNames: { '#st': 'status' }, ExpressionAttributeValues: { ':d': { S: 'DRAFT' }, ':p': { S: payeeId } },
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}
