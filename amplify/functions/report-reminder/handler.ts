import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { reminderMessage } from '../report-intake/core';

// Every 6 hours: if a reported comment (an open CommentFlag) has waited 12 hours, email the moderators again, so none sits past a day.
const db = new DynamoDBClient({});
const sns = new SNSClient({});
const FLAG_TABLE = process.env.COMMENT_FLAG_TABLE_NAME!;
const TOPIC_ARN = process.env.MODERATION_TOPIC_ARN;

export const handler = async () => {
  const oldest: any = await db.send(new QueryCommand({
    TableName: FLAG_TABLE,
    IndexName: 'byStatusAndFirstReported',
    KeyConditionExpression: '#st = :o',
    ExpressionAttributeNames: { '#st': 'status' },
    ExpressionAttributeValues: { ':o': { S: 'open' } },
    ScanIndexForward: true,
    Limit: 1,
    ProjectionExpression: 'firstReportedAt',
  }));
  const oldestIso: string | undefined = oldest.Items?.[0]?.firstReportedAt?.S;
  if (!oldestIso) return { open: 0 };

  let count = 0;
  let key: any;
  let pages = 0;
  do {
    const res: any = await db.send(new QueryCommand({
      TableName: FLAG_TABLE,
      IndexName: 'byStatusAndFirstReported',
      KeyConditionExpression: '#st = :o',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: { ':o': { S: 'open' } },
      Select: 'COUNT',
      ExclusiveStartKey: key,
    }));
    count += res.Count ?? 0;
    key = res.LastEvaluatedKey;
  } while (key && ++pages < 20);

  const msg = reminderMessage(count, oldestIso, Date.now());
  if (!msg) return { open: count, reminded: false };
  if (!TOPIC_ARN) { console.log('moderation reminder (no topic):', msg.subject); return { open: count, reminded: false }; }
  await sns.send(new PublishCommand({ TopicArn: TOPIC_ARN, Subject: msg.subject.slice(0, 99), Message: msg.body }));
  return { open: count, reminded: true };
};
