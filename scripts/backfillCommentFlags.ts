// Builds CommentFlag rows (one per reported comment) from CommentReport rows that are still open, so reports filed
// before the grouped Reports page existed show up there. Safe to run again: an existing flag is never overwritten.
// Does NOT hide any comment (hiding only happens when a new report arrives).
// Usage:  npx tsx scripts/backfillCommentFlags.ts <table-suffix>            (prints what it would do)
//         npx tsx scripts/backfillCommentFlags.ts <table-suffix> --apply    (writes the flags)
// <table-suffix> is the id WITHOUT "-NONE" (e.g. ksza7azahbfobkmlxyzaoqnhf4).
import { DynamoDBClient, ScanCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';

const suffix = process.argv[2];
const apply = process.argv.includes('--apply');
if (!suffix) { console.error('Usage: npx tsx scripts/backfillCommentFlags.ts <table-suffix> [--apply]'); process.exit(1); }
const client = new DynamoDBClient({ region: 'us-east-2' });

async function main() {
  const reports: any[] = [];
  let lastKey: any;
  do {
    const res: any = await client.send(new ScanCommand({
      TableName: `CommentReport-${suffix}-NONE`,
      ExclusiveStartKey: lastKey,
      FilterExpression: '#st = :o',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: { ':o': { S: 'open' } },
    }));
    reports.push(...(res.Items ?? []));
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);

  const byComment = new Map<string, any[]>();
  for (const r of reports) {
    const id = r.commentId?.S; if (!id) continue;
    byComment.set(id, [...(byComment.get(id) ?? []), r]);
  }

  let created = 0, skipped = 0;
  for (const [commentId, rows] of byComment) {
    rows.sort((a, b) => (a.createdAt?.S ?? '').localeCompare(b.createdAt?.S ?? ''));
    const first = rows[0], last = rows[rows.length - 1];
    const reporters = Array.from(new Set(rows.map(r => r.userId?.S).filter(Boolean))) as string[];
    const reasons = Array.from(new Set(rows.map(r => r.reason?.S).filter(Boolean))) as string[];
    const now = new Date().toISOString();
    const item: any = {
      id: { S: commentId }, __typename: { S: 'CommentFlag' }, createdAt: { S: now }, updatedAt: { S: now },
      storyId: { S: first.storyId?.S ?? '' }, commentUserId: { S: first.commentUserId?.S ?? '' },
      commentUserName: { S: first.commentUserName?.S ?? '' }, originalContent: { S: first.commentContent?.S ?? '' },
      reportCount: { N: String(reporters.length || rows.length) }, reasons: { S: reasons.sort().join(', ') },
      status: { S: 'open' }, firstReportedAt: { S: first.createdAt?.S ?? now }, lastReportedAt: { S: last.createdAt?.S ?? now },
      hidden: { BOOL: false },
    };
    if (reporters.length) item.reporterIds = { SS: reporters };
    if (reasons.length) item.reasonSet = { SS: reasons };
    console.log(`${apply ? 'create' : 'would create'} flag for comment ${commentId}: ${item.reportCount.N} reporter(s), ${item.reasons.S}`);
    if (!apply) continue;
    try {
      await client.send(new PutItemCommand({ TableName: `CommentFlag-${suffix}-NONE`, Item: item, ConditionExpression: 'attribute_not_exists(id)' }));
      created++;
    } catch (e: any) {
      if (e?.name === 'ConditionalCheckFailedException') skipped++; else throw e;
    }
  }
  console.log({ openReports: reports.length, comments: byComment.size, applied: apply, created, skippedExisting: skipped });
}
main().catch(e => { console.error(e); process.exit(1); });
