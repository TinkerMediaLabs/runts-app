// The real reads and writes for creator-admin (see handler.ts, core.ts, specs section 88).
import { DynamoDBClient, GetItemCommand, QueryCommand, TransactWriteItemsCommand, UpdateItemCommand, PutItemCommand, ScanCommand } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminAddUserToGroupCommand, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';
import { payeeStoryChanges, type PoolUser } from './core';

const dynamo = new DynamoDBClient({});
const cognito = new CognitoIdentityProviderClient({});
const T = {
  story: process.env.STORY_TABLE_NAME!,
  payee: process.env.PAYEE_TABLE_NAME!,
  payeeStory: process.env.PAYEE_STORY_TABLE_NAME!,
  login: process.env.CREATOR_LOGIN_TABLE_NAME!,
};
const POOL = process.env.USER_POOL_ID!;
export const CREATOR_GROUP = 'creator';
const base = (typename: string, nowIso: string) => ({ __typename: { S: typename }, createdAt: { S: nowIso }, updatedAt: { S: nowIso } });

export async function payeeRow(payeeId: string): Promise<{ id: string; name: string; email: string | null } | null> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.payee, Key: { id: { S: payeeId } }, ConsistentRead: true }));
  if (!res.Item) return null;
  return { id: payeeId, name: res.Item.name?.S ?? '', email: res.Item.email?.S ?? null };
}

// ── story payee ──
export async function readStoryPayee(storyId: string): Promise<{ exists: boolean; payeeId: string | null }> {
  const res = await dynamo.send(new GetItemCommand({ TableName: T.story, Key: { id: { S: storyId } }, ProjectionExpression: 'id, poolPayeeId', ConsistentRead: true }));
  return { exists: !!res.Item, payeeId: res.Item?.poolPayeeId?.S || null };
}

// One transaction: the story's two fields, the old payee's list entry and the new one's. `oldPayeeId` is what was read; if the story
// changed since, the condition fails and the caller reads again.
export async function writeStoryPayee(a: { storyId: string; oldPayeeId: string | null; payeeId: string | null; audioBy: string | null; nowIso: string }): Promise<boolean> {
  const { remove, add } = payeeStoryChanges(a.oldPayeeId, a.payeeId, a.storyId);
  const sets: string[] = ['updatedAt = :t'];
  const removes: string[] = [];
  const values: Record<string, any> = { ':t': { S: a.nowIso } };
  if (a.payeeId) { sets.push('poolPayeeId = :p'); values[':p'] = { S: a.payeeId }; } else removes.push('poolPayeeId');
  if (a.audioBy) { sets.push('poolAudioBy = :a'); values[':a'] = { S: a.audioBy }; } else removes.push('poolAudioBy');
  const condition = a.oldPayeeId ? 'attribute_exists(id) AND poolPayeeId = :old' : 'attribute_exists(id) AND attribute_not_exists(poolPayeeId)';
  if (a.oldPayeeId) values[':old'] = { S: a.oldPayeeId };
  const items: any[] = [{
    Update: {
      TableName: T.story, Key: { id: { S: a.storyId } },
      UpdateExpression: `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`,
      ConditionExpression: condition, ExpressionAttributeValues: values,
    },
  }];
  if (remove) items.push({ Delete: { TableName: T.payeeStory, Key: { id: { S: remove } } } });
  if (add) items.push({ Put: { TableName: T.payeeStory, Item: { id: { S: add }, payeeId: { S: a.payeeId! }, storyId: { S: a.storyId }, ...base('PayeeStory', a.nowIso) } } });
  try {
    await dynamo.send(new TransactWriteItemsCommand({ TransactItems: items }));
    return true;
  } catch (e: any) {
    if (e?.name === 'TransactionCanceledException') return false;
    throw e;
  }
}

// ── invitations ──
export async function loginOfPayee(payeeId: string): Promise<{ sub: string; email: string } | null> {
  const res = await dynamo.send(new QueryCommand({
    TableName: T.login, IndexName: 'byPayee', KeyConditionExpression: 'payeeId = :p',
    ExpressionAttributeValues: { ':p': { S: payeeId } }, Limit: 1,
  }));
  const i = res.Items?.[0];
  return i ? { sub: i.id.S!, email: i.email?.S ?? '' } : null;
}

export async function emailBelongsToOtherPayee(email: string, payeeId: string): Promise<boolean> {
  // CreatorLogin is tiny (one row per invited creator); a filtered scan is fine here and avoids another index.
  let key: any;
  do {
    const res = await dynamo.send(new ScanCommand({
      TableName: T.login, ExclusiveStartKey: key, FilterExpression: 'email = :e AND payeeId <> :p',
      ExpressionAttributeValues: { ':e': { S: email }, ':p': { S: payeeId } }, ProjectionExpression: 'id',
    }));
    if ((res.Items ?? []).length) return true;
    key = res.LastEvaluatedKey;
  } while (key);
  return false;
}

const attr = (u: any, name: string) => u.Attributes?.find((x: any) => x.Name === name)?.Value as string | undefined;

export async function usersByEmail(email: string): Promise<PoolUser[]> {
  const res = await cognito.send(new ListUsersCommand({ UserPoolId: POOL, Filter: `email = "${email.replace(/["\\]/g, '')}"`, Limit: 10 }));
  return (res.Users ?? []).map(u => ({
    username: u.Username ?? '', sub: attr(u, 'sub') ?? '', status: u.UserStatus ?? '', emailVerified: attr(u, 'email_verified') === 'true',
  }));
}

// Creates the login (Cognito emails the invitation with a temporary password) and returns its sub.
export async function createLogin(email: string, resend: boolean): Promise<string> {
  const res = await cognito.send(new AdminCreateUserCommand({
    UserPoolId: POOL, Username: email, DesiredDeliveryMediums: ['EMAIL'],
    UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
    ...(resend ? { MessageAction: 'RESEND' as const } : {}),
  }));
  const sub = attr(res.User, 'sub');
  if (!sub) throw new Error('The login was created but its id could not be read.');
  return sub;
}

export async function addToCreatorGroup(username: string): Promise<void> {
  await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: POOL, Username: username, GroupName: CREATOR_GROUP }));
}

export async function saveLink(a: { sub: string; payeeId: string; email: string; nowIso: string }): Promise<void> {
  await dynamo.send(new PutItemCommand({
    TableName: T.login,
    Item: { id: { S: a.sub }, payeeId: { S: a.payeeId }, email: { S: a.email }, invitedAt: { S: a.nowIso }, ...base('CreatorLogin', a.nowIso) },
  }));
  await dynamo.send(new UpdateItemCommand({
    TableName: T.payee, Key: { id: { S: a.payeeId } },
    UpdateExpression: 'SET loginEmail = :e, invitedAt = :t, updatedAt = :t',
    ExpressionAttributeValues: { ':e': { S: a.email }, ':t': { S: a.nowIso } },
  }));
}
