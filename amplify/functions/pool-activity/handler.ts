import type { DynamoDBStreamEvent } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { commentChange, ratingChange, type ActivityChange } from './core';
import { applyChange, reconcile } from './store';

// Two streams feed one function: UserRating (a rating given or changed) and Comment (posted, hidden, restored). Each change is written to
// the person's PoolActivityMonth row and the totals are reconciled. Everything here is safe to repeat, so a retried batch cannot double count.
export const handler = async (event: DynamoDBStreamEvent) => {
  let done = 0;
  for (const r of event.Records) {
    if (!r.eventName || !r.dynamodb) continue;
    const arn = r.eventSourceARN ?? '';
    const rec = {
      eventName: r.eventName,
      at: r.dynamodb.ApproximateCreationDateTime ? r.dynamodb.ApproximateCreationDateTime * 1000 : Date.now(),
      oldImage: r.dynamodb.OldImage ? unmarshall(r.dynamodb.OldImage as any) : undefined,
      newImage: r.dynamodb.NewImage ? unmarshall(r.dynamodb.NewImage as any) : undefined,
    };
    const change: ActivityChange | null = /table\/UserRating-/.test(arn) ? ratingChange(rec) : /table\/Comment-/.test(arn) ? commentChange(rec) : null;
    if (!change) continue;
    await applyChange(change);
    await reconcile(change.userId, change.storyId, change.month);
    done++;
  }
  console.log(`pool-activity: ${event.Records.length} records, ${done} changes`);
};
