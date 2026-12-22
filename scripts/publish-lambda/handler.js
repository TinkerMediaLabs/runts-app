'use strict';

const {
    DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, ScanCommand, QueryCommand,
} = require('@aws-sdk/client-dynamodb');
const { S3Client, CopyObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { marshall, unmarshall } = require('@aws-sdk/util-dynamodb');
const { authorize, corsHeaders } = require('./auth');

// NOTE: these are DynamoDB TABLE-NAME suffixes (Model-<suffix>-NONE), NOT AppSync API ids.
const REGION         = 'us-east-2';
const STAGING_ID     = '5ojmsd7i5nbq5foh2wefkdhj3e';
const PROD_ID        = 'nzvkuznrzjfc5kud3vfik5j7ey';
const STAGING_BUCKET = 'amplify-runts-staging-san-runtsstoragebucketf8df8e-ixeas7ief3e3';
const PROD_BUCKET    = 'amplify-di214r77g48tp-pro-runtsstoragebucketf8df8e-dwm5plyozk1b';

const dynamo = new DynamoDBClient({ region: REGION });
const s3     = new S3Client({ region: REGION });

const stg  = (model) => `${model}-${STAGING_ID}-NONE`;
const prod = (model) => `${model}-${PROD_ID}-NONE`;

let CORS = corsHeaders(undefined, process.env);   // reset for each request from the caller's website (see handler)

// ── DynamoDB helpers ────────────────────────────────────────────────────────

async function getItem(table, id) {
    const res = await dynamo.send(new GetItemCommand({ TableName: table, Key: marshall({ id }) }));
    return res.Item ? unmarshall(res.Item) : null;
}

async function upsertItem(table, item) {
    await dynamo.send(new PutItemCommand({ TableName: table, Item: marshall(item, { removeUndefinedValues: true }) }));
}

async function createIfNotExists(table, item) {
    try {
        await dynamo.send(new PutItemCommand({
            TableName: table,
            Item: marshall(item, { removeUndefinedValues: true }),
            ConditionExpression: 'attribute_not_exists(id)',
        }));
        return 'created';
    } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') return 'exists';
        throw err;
    }
}

// Production can already hold the same tag or universe under a different id (the production CMS creates them by
// name). Copying the staging row by id would then add a second one with the same name. This finds that existing
// row so the publish reuses it. Tag: same name, same type and same erotic flag. Universe: same name.
async function prodTwinByName(model, row) {
    if (!row?.nameLower) return null;
    const pk = row.searchPk ?? (model === 'Tag' ? (row.isErotic ? 'EROTIC' : 'REGULAR') : 'ALL');
    const res = await dynamo.send(new QueryCommand({
        TableName: prod(model),
        IndexName: 'byName',
        KeyConditionExpression: 'searchPk = :p AND nameLower = :n',
        ExpressionAttributeValues: marshall({ ':p': pk, ':n': row.nameLower }),
        Limit: 25,
    }));
    const hits = (res.Items || []).map(i => unmarshall(i)).filter(r => r.id !== row.id &&
        (model !== 'Tag' || ((r.tagType || null) === (row.tagType || null) && !!r.isErotic === !!row.isErotic)));
    return hits[0] ?? null;
}

async function deleteItem(table, id) {
    await dynamo.send(new DeleteItemCommand({ TableName: table, Key: marshall({ id }) }));
}

// All join rows for a story. Uses the byStoryId index (query, not scan). If a table does not have the
// index yet (e.g. production before the scaled schema is deployed) it falls back to a filtered scan.
async function linksForStory(table, storyId) {
    const items = [];
    let lastKey;
    try {
        do {
            const res = await dynamo.send(new QueryCommand({
                TableName: table,
                IndexName: 'byStoryId',
                KeyConditionExpression: 'storyId = :s',
                ExpressionAttributeValues: marshall({ ':s': storyId }),
                ExclusiveStartKey: lastKey,
            }));
            items.push(...(res.Items || []).map(i => unmarshall(i)));
            lastKey = res.LastEvaluatedKey;
        } while (lastKey);
        return items;
    } catch (err) {
        if (err.name !== 'ValidationException') throw err;
        console.warn(`${table}: byStoryId index missing, falling back to scan`);
    }
    const out = [];
    lastKey = undefined;
    do {
        const res = await dynamo.send(new ScanCommand({
            TableName: table,
            FilterExpression: 'storyId = :s',
            ExpressionAttributeValues: marshall({ ':s': storyId }),
            ExclusiveStartKey: lastKey,
        }));
        out.push(...(res.Items || []).map(i => unmarshall(i)));
        lastKey = res.LastEvaluatedKey;
    } while (lastKey);
    return out;
}

// Make production's links for this story exactly match staging's: keep one row per target id,
// create the missing ones, delete removed ones and duplicates.
async function syncLinks(model, fk, storyId, stagingLinks, log) {
    const wanted = new Map();
    for (const l of stagingLinks) if (l[fk] && !wanted.has(l[fk])) wanted.set(l[fk], l);

    const existing = await linksForStory(prod(model), storyId);
    const seen = new Set();
    let deleted = 0;
    for (const row of existing) {
        if (!wanted.has(row[fk]) || seen.has(row[fk])) {
            await deleteItem(prod(model), row.id);
            deleted++;
        } else {
            seen.add(row[fk]);
        }
    }
    let created = 0;
    for (const [targetId, link] of wanted) {
        if (seen.has(targetId)) continue;
        const { liveTagId: _l, ...linkFields } = link;   // production's tag-index-sync sets this
        const res = await createIfNotExists(prod(model), linkFields);
        if (res === 'created') created++;
    }
    log.push(`${model}: ${wanted.size} link(s) in sync (${created} created, ${deleted} removed)`);
}

// Picture-book scenes for a story, in time order (byStoryAndStart index; at most ~60 per story).
// A table that does not exist yet (production before the scenes schema is deployed) counts as "no scenes".
async function scenesForStory(table, storyId) {
    const items = [];
    let lastKey;
    try {
        do {
            const res = await dynamo.send(new QueryCommand({
                TableName: table,
                IndexName: 'byStoryAndStart',
                KeyConditionExpression: 'storyId = :s',
                ExpressionAttributeValues: marshall({ ':s': storyId }),
                ExclusiveStartKey: lastKey,
            }));
            items.push(...(res.Items || []).map(i => unmarshall(i)));
            lastKey = res.LastEvaluatedKey;
        } while (lastKey);
    } catch (err) {
        if (err.name === 'ResourceNotFoundException') {
            console.warn(`${table}: table not found, treating as no scenes`);
            return { items: [], missing: true };
        }
        throw err;
    }
    return { items, missing: false };
}

// Make production's scenes for this story exactly match staging's: copy images, upsert rows, delete the rest.
async function syncScenes(storyId, log) {
    const staged = await scenesForStory(stg('StoryScene'), storyId);
    if (staged.items.length === 0) {
        const prodScenes = await scenesForStory(prod('StoryScene'), storyId);
        for (const row of prodScenes.items) await deleteItem(prod('StoryScene'), row.id);
        if (prodScenes.items.length) log.push(`Scenes: removed ${prodScenes.items.length} (none in staging)`);
        return;
    }
    const prodScenes = await scenesForStory(prod('StoryScene'), storyId);
    if (prodScenes.missing) throw new Error('Production has no StoryScene table yet. Deploy the production schema first.');
    const keep = new Set(staged.items.map(r => r.id));
    let removed = 0;
    for (const row of prodScenes.items) {
        if (!keep.has(row.id)) { await deleteItem(prod('StoryScene'), row.id); removed++; }
    }
    let copied = 0;
    for (const row of staged.items) {
        if (await copyS3Asset(row.imageUri)) copied++;
        await upsertItem(prod('StoryScene'), row);
    }
    log.push(`Scenes: ${staged.items.length} in sync (${copied} image(s) copied, ${removed} removed)`);
}

// ── S3 helper ───────────────────────────────────────────────────────────────

async function copyS3Asset(key) {
    if (!key || key.startsWith('http')) return false;
    try {
        await s3.send(new HeadObjectCommand({ Bucket: STAGING_BUCKET, Key: key }));
        await s3.send(new CopyObjectCommand({
            CopySource: `${STAGING_BUCKET}/${encodeURIComponent(key).replace(/%2F/g, '/')}`,
            Bucket: PROD_BUCKET,
            Key: key,
        }));
        console.log(`Copied S3: ${key}`);
        return true;
    } catch (err) {
        console.warn(`S3 copy skipped for ${key}: ${err.message}`);
        return false;
    }
}

// ── Handler ─────────────────────────────────────────────────────────────────

// Home layout: make the production HomeSection table an exact copy of staging's (a few dozen rows at most).
async function scanAll(table) {
    const items = [];
    let key;
    do {
        const res = await dynamo.send(new ScanCommand({ TableName: table, ExclusiveStartKey: key }));
        for (const it of res.Items ?? []) items.push(unmarshall(it));
        key = res.LastEvaluatedKey;
    } while (key);
    return items;
}

// Rows of one layout (HOME, TAG_DEFAULT or TAG#<id>) via the layoutPk index, so this scales with many genres.
async function layoutRows(table, layoutPk) {
    const items = [];
    let key;
    do {
        const res = await dynamo.send(new QueryCommand({
            TableName: table, IndexName: 'byLayoutAndOrder',
            KeyConditionExpression: 'layoutPk = :p', ExpressionAttributeValues: marshall({ ':p': layoutPk }),
            ExclusiveStartKey: key,
        }));
        for (const it of res.Items ?? []) items.push(unmarshall(it));
        key = res.LastEvaluatedKey;
    } while (key);
    return items;
}

// Make production's copy of one layout exactly match staging's.
async function publishLayout(layoutPk) {
    if (!/^(HOME|DISCOVER|TAG_DEFAULT|TAG#[\w-]+)$/.test(layoutPk ?? '')) throw new Error('Invalid layoutPk');
    const staged = await layoutRows(stg('HomeSection'), layoutPk);
    const live = await layoutRows(prod('HomeSection'), layoutPk);
    const keep = new Set(staged.map(r => r.id));
    for (const row of staged) await upsertItem(prod('HomeSection'), row);
    let removed = 0;
    for (const row of live) {
        if (!keep.has(row.id)) { await deleteItem(prod('HomeSection'), row.id); removed++; }
    }
    return { success: true, count: staged.length, removed };
}

exports.handler = async (event) => {
    const origin = event.headers?.origin ?? event.headers?.Origin;
    CORS = corsHeaders(origin, process.env);
    if (event.requestContext?.http?.method === 'OPTIONS') {
        return { statusCode: 200, headers: CORS, body: '' };
    }

    const who = await authorize(event, process.env);
    if (!who.ok) {
        return { statusCode: who.status, headers: CORS, body: JSON.stringify({ error: who.error }) };
    }

    let storyId, kind, layoutPk;
    try { ({ storyId, kind, layoutPk } = JSON.parse(event.body ?? '{}')); }
    catch { return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }
    if (kind === 'homeLayout' || kind === 'layout') {
        try { return { statusCode: 200, headers: CORS, body: JSON.stringify(await publishLayout(kind === 'homeLayout' ? 'HOME' : layoutPk)) }; }
        catch (err) { console.error(err); return { statusCode: 500, headers: CORS, body: JSON.stringify({ success: false, error: err.message }) }; }
    }
    if (!storyId) return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: 'storyId required' }) };

    try {
        const log = [];

        // 1. Story
        const story = await getItem(stg('Story'), storyId);
        if (!story) return { statusCode: 404, headers: CORS, body: JSON.stringify({ error: 'Story not found in staging' }) };
        log.push(`Found story: "${story.title}"`);

        // 2. Author
        let author = null;
        if (story.authorId) {
            author = await getItem(stg('Author'), story.authorId);
            if (author) log.push(`Found author: "${author.name}"`);
        }

        // 3. Universe
        let universe = null;
        if (story.universeId) {
            universe = await getItem(stg('Universe'), story.universeId);
            if (universe) log.push(`Found universe: "${universe.name}"`);
        }

        // 4. Join rows (indexed query)
        const storyTagLinks      = await linksForStory(stg('StoryTag'), storyId);
        const storyNarratorLinks = await linksForStory(stg('StoryNarrator'), storyId);
        log.push(`Found ${storyTagLinks.length} StoryTag and ${storyNarratorLinks.length} StoryNarrator record(s)`);

        // 5. Tags and narrators
        const tagIds = [...new Set([
            ...storyTagLinks.map(l => l.tagId), story.primaryTagId, story.secondaryTagId,
        ].filter(Boolean))];
        const tags = (await Promise.all(tagIds.map(id => getItem(stg('Tag'), id)))).filter(Boolean);

        const narratorIds = [...new Set(storyNarratorLinks.map(l => l.narratorId).filter(Boolean))];
        const narrators = (await Promise.all(narratorIds.map(id => getItem(stg('Narrator'), id)))).filter(Boolean);
        log.push(`Found ${tags.length} tag(s), ${narrators.length} narrator(s)`);

        // Staging tag id -> the id production should use (its own copy if it already has one by that name).
        const tagIdMap = new Map();
        for (const t of tags) {
            const sameId = await getItem(prod('Tag'), t.id);
            const twin = sameId ? null : await prodTwinByName('Tag', t);
            tagIdMap.set(t.id, twin ? twin.id : t.id);
            if (twin) log.push(`Tag "${t.name}": production already has it (${twin.id}), reusing it`);
        }
        const mapTag = (id) => (id && tagIdMap.get(id)) || id;
        let universeProdId = story.universeId;

        // 6. Copy reference records (create only if missing; never overwrite production edits)
        if (author) {
            log.push(`Author: ${await createIfNotExists(prod('Author'), author)}`);
            if (author.profilePicUri) await copyS3Asset(author.profilePicUri);
        }
        if (universe) {
            const sameId = await getItem(prod('Universe'), universe.id);
            const twin = sameId ? null : await prodTwinByName('Universe', universe);
            if (twin) {
                universeProdId = twin.id;
                log.push(`Universe "${universe.name}": production already has it (${twin.id}), reusing it`);
            } else {
                log.push(`Universe: ${await createIfNotExists(prod('Universe'), universe)}`);
            }
        }
        for (const n of narrators) {
            log.push(`Narrator "${n.name}": ${await createIfNotExists(prod('Narrator'), n)}`);
            if (n.profilePicUri) await copyS3Asset(n.profilePicUri);
        }
        for (const tag of tags) {
            if (tagIdMap.get(tag.id) !== tag.id) continue;   // production's own copy is reused (see above)
            // storyCount is maintained by the tag-count-aggregator from StoryTag inserts in production;
            // copying staging's count would double-count, so new tags start at 0.
            const res = await createIfNotExists(prod('Tag'), { ...tag, storyCount: 0 });
            log.push(`Tag "${tag.name}": ${res}`);
            if (tag.imageUri) await copyS3Asset(tag.imageUri);
            if (tag.tileImageUri && tag.tileImageUri !== tag.imageUri) await copyS3Asset(tag.tileImageUri);
            if (tag.heroImageUri && tag.heroImageUri !== tag.imageUri) await copyS3Asset(tag.heroImageUri);
        }

        // 7. Story assets
        if (story.imageUri) await copyS3Asset(story.imageUri);
        if (story.audioUri) await copyS3Asset(story.audioUri);

        // 8. Story (always a draft in production).
        // Counters (listens, ratings, comments) belong to production: keep the existing values on a
        // re-publish and start new stories at zero instead of carrying staging test numbers across.
        // liveTagId is maintained by production's tag-index-sync, never copied from staging.
        const existingProd = await getItem(prod('Story'), storyId);
        const { liveTagId: _liveTagId, ...storyFields } = story;
        await upsertItem(prod('Story'), {
            ...storyFields,
            primaryTagId:   mapTag(story.primaryTagId),
            secondaryTagId: mapTag(story.secondaryTagId),
            universeId:     universeProdId,
            live: 'false',
            numListens:  existingProd?.numListens  ?? 0,
            numRatings:  existingProd?.numRatings  ?? 0,
            numComments: existingProd?.numComments ?? 0,
            avgRating:   existingProd?.avgRating,
        });
        log.push(`Story upserted to production (live: false${existingProd ? ', production counters kept' : ''})`);

        // 9. Links mirror staging exactly (removed tags/narrators and duplicates are cleaned up)
        await syncLinks('StoryTag', 'tagId', storyId, storyTagLinks.map(l => ({ ...l, tagId: mapTag(l.tagId) })), log);
        await syncLinks('StoryNarrator', 'narratorId', storyId, storyNarratorLinks, log);

        // 10. Picture-book scenes mirror staging exactly (rows, images, removed scenes)
        await syncScenes(storyId, log);

        return {
            statusCode: 200,
            headers: CORS,
            body: JSON.stringify({
                success: true, storyId, title: story.title, log,
                message: 'Published to production as draft. Go to admin.tinkermedia.net to make it live.',
            }),
        };
    } catch (err) {
        console.error('Publish error:', err);
        return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: err.message }) };
    }
};
