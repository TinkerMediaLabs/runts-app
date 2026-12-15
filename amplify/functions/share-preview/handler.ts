import { getSignedUrl } from '@aws-sdk/cloudfront-signer';
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { parseRoute, isShowable, coverPath, buildPage, buildProfilePage, profilePicPath, isProfileShowable, pickScheme, DEFAULT_ICON, type PreviewStory, type PreviewProfile, type ProfileKind } from './preview';

const dynamo = new DynamoDBClient({});
const SITE = process.env.SITE_ORIGIN || 'https://tinkermedia.net';
const DEFAULT_SCHEME = process.env.APP_SCHEME || 'runts';

async function getStory(id: string): Promise<PreviewStory | null> {
  const table = process.env.STORY_TABLE_NAME;
  if (!table) throw new Error('Not configured');
  const res = await dynamo.send(new GetItemCommand({
    TableName: table, Key: { id: { S: id } },
    ProjectionExpression: 'id, title, summary, authorId, imageUri, live, isErotic, #d',
    ExpressionAttributeNames: { '#d': 'duration' },
  }));
  return res.Item ? (unmarshall(res.Item) as PreviewStory) : null;
}

async function getAuthorName(authorId: unknown): Promise<string> {
  const table = process.env.AUTHOR_TABLE_NAME;
  if (!table || typeof authorId !== 'string' || !authorId) return '';
  try {
    const res = await dynamo.send(new GetItemCommand({ TableName: table, Key: { id: { S: authorId } }, ProjectionExpression: '#n', ExpressionAttributeNames: { '#n': 'name' } }));
    return res.Item?.name?.S ?? '';
  } catch { return ''; }
}

const PROFILE_TABLE_ENV: Record<ProfileKind, string> = { author: 'AUTHOR_TABLE_NAME', narrator: 'NARRATOR_TABLE_NAME' };

// An author or narrator by id: name, bio and picture path only (nothing else about them leaves the table).
async function getProfile(kind: ProfileKind, id: string): Promise<PreviewProfile | null> {
  const table = process.env[PROFILE_TABLE_ENV[kind]];
  if (!table) return null;
  try {
    const res = await dynamo.send(new GetItemCommand({
      TableName: table, Key: { id: { S: id } },
      ProjectionExpression: 'id, #n, bio, profilePicUri', ExpressionAttributeNames: { '#n': 'name' },
    }));
    return res.Item ? (unmarshall(res.Item) as PreviewProfile) : null;
  } catch { return null; }
}

// A 302 to a short-lived signed link for a file on the audio CDN, or to the Runts icon when there is no usable path.
function signedRedirect(path: string | null) {
  const domain = process.env.AUDIO_CDN_DOMAIN, keyPairId = process.env.AUDIO_KEY_PAIR_ID, keyB64 = process.env.CLOUDFRONT_PRIVATE_KEY_B64;
  let location = DEFAULT_ICON;
  if (path && domain && keyPairId && keyB64) {
    const url = `https://${domain}/${path.split('/').map(encodeURIComponent).join('/')}`;
    location = getSignedUrl({
      url, keyPairId, privateKey: Buffer.from(keyB64, 'base64').toString('utf8'),
      dateLessThan: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
  }
  return { statusCode: 302, headers: { Location: location, 'Cache-Control': 'public, max-age=60' }, body: '' };
}

const html = (body: string, maxAge: number) => ({
  statusCode: 200,
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': `public, max-age=${maxAge}` },
  body,
});

// GET /story/<id>: the preview page. GET /image/<id>: redirects to the story's cover (a fresh signed link), or to the
// Runts icon when the story has none or is not shareable.
export const handler = async (event: any) => {
  const route = parseRoute(event.rawPath);
  const host = event.requestContext?.domainName;
  const selfOrigin = host ? `https://${host}` : SITE;
  const scheme = pickScheme(event.queryStringParameters?.scheme, DEFAULT_SCHEME);

  if (!route) return html(buildPage({ story: null, pageUrl: SITE, imageUrl: null, appLink: `${scheme}://` }), 300);

  // /author/<id> and /narrator/<id>: the profile page; /pic/<kind>/<id>: the picture.
  if (route.kind === 'profile') {
    const profile = await getProfile(route.profile, route.id);
    const show = isProfileShowable(profile);
    return html(buildProfilePage({
      kind: route.profile,
      profile: show ? profile : null,
      pageUrl: `https://runts.app/${route.profile}/${route.id}`,
      imageUrl: profilePicPath(profile) ? `${selfOrigin}/pic/${route.profile}/${route.id}` : null,
      appLink: `${scheme}://${route.profile}/${route.id}`,
    }), show ? 300 : 60);
  }
  if (route.kind === 'pic') return signedRedirect(profilePicPath(await getProfile(route.profile, route.id)));

  let story: PreviewStory | null = null;
  try { story = await getStory(route.id); } catch { story = null; }

  if (route.kind === 'image') return signedRedirect(coverPath(story));

  const show = isShowable(story);
  const authorName = show ? await getAuthorName(story!.authorId) : '';
  return html(buildPage({
    story: show ? story : null,
    authorName,
    pageUrl: `https://runts.app/story/${route.id}`,
    imageUrl: coverPath(story) ? `${selfOrigin}/image/${route.id}` : null,
    appLink: `${scheme}://story/${route.id}`,
  }), show ? 300 : 60);
};
