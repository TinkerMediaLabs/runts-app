import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { cleanStoryId } from './core';
import { monthOfMs } from '../pool-activity/core';
import { applyShare, reconcile } from '../pool-activity/store';

// Called by the app when a signed-in person shares a story. Records one share per person, story and month, then counts it
// if that person qualified as a listener of the story this month (pool-activity does the same for ratings and comments).
// Nothing here can fail the share itself: the app ignores errors from this call.
const db = new DynamoDBClient({});
const STORY_TABLE = process.env.STORY_TABLE_NAME!;

export const handler = async (event: any): Promise<boolean> => {
  const sub: string | undefined = event.identity?.sub;
  if (!sub) throw new Error('Not authorized');
  const storyId = cleanStoryId(event.arguments?.storyId);
  if (!storyId) throw new Error('Unknown story');
  // Only a live story can be shared for credit (stops junk rows for made-up ids).
  const s = await db.send(new GetItemCommand({ TableName: STORY_TABLE, Key: { id: { S: storyId } }, ProjectionExpression: '#l', ExpressionAttributeNames: { '#l': 'live' } }));
  if (s.Item?.live?.S !== 'true') return false;
  const now = Date.now();
  const month = monthOfMs(now);
  const first = await applyShare(sub, storyId, month, new Date(now).toISOString());
  if (first) await reconcile(sub, storyId, month);   // later taps change nothing, so skip the reads
  return true;
};
