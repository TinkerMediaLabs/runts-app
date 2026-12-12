import { DynamoDBClient, UpdateItemCommand, GetItemCommand, QueryCommand, DeleteItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBStreamEvent, DynamoDBRecord } from 'aws-lambda';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { bandOf, liveTagBandOf } from './bands';
import { liveYearOf } from './years';
import { narratorLinkKeysOf, narratorLinkInSync } from './narrators';

// Keeps the "live stories of a tag" indexes in step, whoever writes the data (CMS, publish Lambda,
// restore scripts):
//   Story.liveTagId    = primaryTagId while live === 'true', otherwise REMOVED (sparse index: drafts are
//                        simply not in it, so tag pages never need to filter drafts out).
//   Story.liveYear     = "<publishedYear>" while live (plus "E" for an erotic story), otherwise REMOVED (sparse): the
//                        "live stories published in a year" index (see years.ts).
//   PremiumAudio rows  = one row (id = the audio file path) per premium story, so audio-links can keep premium audio
//                        from free listeners with a direct lookup by path.
//   StoryTag.liveTagId = tagId while the story is live, otherwise removed.
//   StoryNarrator.liveNarratorId = narratorId while the story is live, otherwise removed; StoryNarrator.publishedAt = the
//                        story's publishedAt (sort key): the "live stories of a narrator, newest first" index (see narrators.ts).
//   StoryTag.publishedAt = the story's publishedAt (sort key).
//   StoryTag.durationBand = the story's duration in 15-minute steps; StoryTag.liveTagBand = "<tagId>#<band>" while the
//                        story is live (sparse). Together they index "live stories of a tag in a length band, newest first".
// Also: when a Story is DELETED, its StoryTag and StoryNarrator link rows are deleted too (the CMS delete only
// removes the Story row). Deleting StoryTag rows lets tag-count-aggregator decrement the tag counts.
// Sources: Story stream (INSERT/MODIFY), StoryTag stream (INSERT only) and StoryNarrator stream (INSERT only). Every write is skipped when the
// value is already right, so the MODIFY events our own writes cause end the chain immediately.
const dynamo = new DynamoDBClient({});
const STORY_TABLE = process.env.STORY_TABLE_NAME!;
const STORYTAG_TABLE = process.env.STORYTAG_TABLE_NAME!;
const STORYNARRATOR_TABLE = process.env.STORYNARRATOR_TABLE_NAME!;
const PREMIUM_AUDIO_TABLE = process.env.PREMIUM_AUDIO_TABLE_NAME!;

const isCondFail = (e: any) => e?.name === 'ConditionalCheckFailedException';

async function setOrRemove(table: string, key: Record<string, any>, attrs: Record<string, string | number | undefined>) {
  const sets: string[] = []; const removes: string[] = [];
  const names: Record<string, string> = {}; const values: Record<string, any> = {};
  let n = 0;
  for (const [attr, val] of Object.entries(attrs)) {
    const nk = `#a${n}`; names[nk] = attr;
    if (val === undefined) removes.push(nk);
    else { const vk = `:v${n}`; values[vk] = typeof val === 'number' ? { N: String(val) } : { S: val }; sets.push(`${nk} = ${vk}`); }
    n++;
  }
  const expr = [sets.length ? `SET ${sets.join(', ')}` : '', removes.length ? `REMOVE ${removes.join(', ')}` : ''].filter(Boolean).join(' ');
  try {
    await dynamo.send(new UpdateItemCommand({
      TableName: table, Key: key, UpdateExpression: expr,
      ConditionExpression: 'attribute_exists(id)',
      ExpressionAttributeNames: names,
      ...(Object.keys(values).length ? { ExpressionAttributeValues: values } : {}),
    }));
  } catch (e) {
    if (!isCondFail(e)) throw e; // row deleted meanwhile - nothing to do
    console.warn('tag-index-sync: row missing, skipped', table, JSON.stringify(key));
  }
}

const liveOf = (story: any) => story?.live === 'true';

async function syncStoryTagRow(link: any, story: any) {
  const live = liveOf(story);
  const wantLive = live ? link.tagId : undefined;
  const wantPub = story?.publishedAt ?? undefined;
  const wantBand = bandOf(story?.duration);
  const wantLiveBand = liveTagBandOf(link.tagId, live, wantBand);
  if (link.liveTagId === wantLive && link.publishedAt === wantPub &&
      link.durationBand === wantBand && link.liveTagBand === wantLiveBand) return;
  await setOrRemove(STORYTAG_TABLE, { id: { S: link.id } }, {
    liveTagId: wantLive, publishedAt: wantPub, durationBand: wantBand, liveTagBand: wantLiveBand,
  });
}

async function syncStoryNarratorRow(link: any, story: any) {
  const want = narratorLinkKeysOf(link, story);
  if (narratorLinkInSync(link, want)) return;
  await setOrRemove(STORYNARRATOR_TABLE, { id: { S: link.id } }, {
    liveNarratorId: want.liveNarratorId, publishedAt: want.publishedAt,
  });
}

async function deleteLinks(table: string, storyId: string) {
  let lastKey: any;
  do {
    const res: any = await dynamo.send(new QueryCommand({
      TableName: table, IndexName: 'byStoryId',
      KeyConditionExpression: 'storyId = :s', ExpressionAttributeValues: { ':s': { S: storyId } },
      ExclusiveStartKey: lastKey,
    }));
    for (const it of res.Items ?? []) {
      await dynamo.send(new DeleteItemCommand({ TableName: table, Key: { id: it.id } }));
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
}

const AUDIO_PREFIX = 'stories/audio/';
const audioPathOf = (s: any): string | undefined =>
  typeof s?.audioUri === 'string' && s.audioUri.startsWith(AUDIO_PREFIX) ? s.audioUri : undefined;

// Keeps the PremiumAudio row for a story right: present while the story is premium, gone when it is not, when its
// audio file changes, or when the story is deleted. Both writes are safe to repeat.
async function syncPremiumAudio(story: any | null, old: any | null) {
  const wantPath = story?.isPremium === true ? audioPathOf(story) : undefined;
  const oldPath = old?.isPremium === true ? audioPathOf(old) : undefined;
  if (oldPath && oldPath !== wantPath) {
    await dynamo.send(new DeleteItemCommand({ TableName: PREMIUM_AUDIO_TABLE, Key: { id: { S: oldPath } } }));
  }
  if (wantPath && wantPath !== oldPath) {
    await dynamo.send(new PutItemCommand({
      TableName: PREMIUM_AUDIO_TABLE,
      Item: { id: { S: wantPath }, storyId: { S: story.id }, __typename: { S: 'PremiumAudio' },
              createdAt: { S: new Date().toISOString() }, updatedAt: { S: new Date().toISOString() } },
    }));
  }
}

async function handleStory(record: DynamoDBRecord) {
  if (record.eventName === 'REMOVE') {
    const gone: any = record.dynamodb?.OldImage ? unmarshall(record.dynamodb.OldImage as any) : null;
    if (gone) await syncPremiumAudio(null, gone);
    if (gone?.id) {
      await deleteLinks(STORYTAG_TABLE, gone.id);
      await deleteLinks(STORYNARRATOR_TABLE, gone.id);
    }
    return;
  }
  if (!record.dynamodb?.NewImage) return;
  const story: any = unmarshall(record.dynamodb.NewImage as any);
  const old: any = record.dynamodb.OldImage ? unmarshall(record.dynamodb.OldImage as any) : null;

  // One write for both sparse index keys, and only when one of them is wrong (our own write's MODIFY event then
  // finds both right and ends the chain).
  const wantLiveTag = liveOf(story) && story.primaryTagId ? story.primaryTagId : undefined;
  const wantLiveYear = liveYearOf(liveOf(story), story.publishedYear, story.isErotic === 'true');
  const indexFix: Record<string, string | undefined> = {};
  if (story.liveTagId !== wantLiveTag) indexFix.liveTagId = wantLiveTag;
  if (story.liveYear !== wantLiveYear) indexFix.liveYear = wantLiveYear;
  if (Object.keys(indexFix).length) await setOrRemove(STORY_TABLE, { id: { S: story.id } }, indexFix);
  await syncPremiumAudio(story, old);

  // Propagate to this story's StoryTag rows only when live / publishedAt / duration actually changed.
  const changed = !old || old.live !== story.live || old.publishedAt !== story.publishedAt || old.duration !== story.duration;
  if (!changed) return;
  let lastKey: any;
  do {
    const res: any = await dynamo.send(new QueryCommand({
      TableName: STORYTAG_TABLE, IndexName: 'byStoryId',
      KeyConditionExpression: 'storyId = :s', ExpressionAttributeValues: { ':s': { S: story.id } },
      ExclusiveStartKey: lastKey,
    }));
    for (const it of res.Items ?? []) await syncStoryTagRow(unmarshall(it), story);
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  // Same for this story's narrator links (live / publishedAt are all they carry).
  lastKey = undefined;
  do {
    const res: any = await dynamo.send(new QueryCommand({
      TableName: STORYNARRATOR_TABLE, IndexName: 'byStoryId',
      KeyConditionExpression: 'storyId = :s', ExpressionAttributeValues: { ':s': { S: story.id } },
      ExclusiveStartKey: lastKey,
    }));
    for (const it of res.Items ?? []) await syncStoryNarratorRow(unmarshall(it), story);
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
}

async function handleStoryTagInsert(record: DynamoDBRecord) {
  if (record.eventName !== 'INSERT' || !record.dynamodb?.NewImage) return;
  const link: any = unmarshall(record.dynamodb.NewImage as any);
  if (!link.storyId) return;
  const { Item } = await dynamo.send(new GetItemCommand({ TableName: STORY_TABLE, Key: { id: { S: link.storyId } } }));
  if (!Item) { console.warn('tag-index-sync: story not found for link', link.id, link.storyId); return; }
  await syncStoryTagRow(link, unmarshall(Item));
}

async function handleStoryNarratorInsert(record: DynamoDBRecord) {
  if (record.eventName !== 'INSERT' || !record.dynamodb?.NewImage) return;
  const link: any = unmarshall(record.dynamodb.NewImage as any);
  if (!link.storyId) return;
  const { Item } = await dynamo.send(new GetItemCommand({ TableName: STORY_TABLE, Key: { id: { S: link.storyId } } }));
  if (!Item) { console.warn('tag-index-sync: story not found for narrator link', link.id, link.storyId); return; }
  await syncStoryNarratorRow(link, unmarshall(Item));
}

export const handler = async (event: DynamoDBStreamEvent) => {
  for (const record of event.Records) {
    const arn = record.eventSourceARN ?? '';
    // ARN looks like arn:aws:dynamodb:<region>:<account>:table/<name>/stream/<time> (a colon, not a slash, before "table").
    if (arn.includes(`:table/${STORYTAG_TABLE}/`)) await handleStoryTagInsert(record);
    else if (arn.includes(`:table/${STORYNARRATOR_TABLE}/`)) await handleStoryNarratorInsert(record);
    else await handleStory(record);
  }
};
