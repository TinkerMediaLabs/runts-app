// Story links the app opens: the web link people share (https://runts.app/story/<id>, and the older https://tinkermedia.net/runts/story/<id>) and the app's own
// address the preview page's "Open in Runts" button uses (runts://story/<id>, also runts-dev:// and runts-staging://).
const WEB = /^https?:\/\/(?:www\.)?(?:runts\.app\/story|tinkermedia\.net\/runts\/story)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;
// Development and staging share links: <function address>/story/<id>?scheme=...
const PREVIEW = /^https:\/\/[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws\/story\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;
const APP = /^runts(?:-dev|-staging)?:\/\/story\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;

// Author and narrator page links: https://runts.app/author/<id>, https://runts.app/narrator/<id>, the app's own
// runts://author/<id> and the development/staging preview address. Same id rules as story links.
export type ProfileKind = 'author' | 'narrator';
const PROFILE_WEB = /^https?:\/\/(?:www\.)?runts\.app\/(author|narrator)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;
const PROFILE_PREVIEW = /^https:\/\/[a-z0-9]+\.lambda-url\.[a-z0-9-]+\.on\.aws\/(author|narrator)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;
const PROFILE_APP = /^runts(?:-dev|-staging)?:\/\/(author|narrator)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/i;

export function parseProfileLink(url: string | null | undefined): { kind: ProfileKind; id: string } | null {
  if (!url) return null;
  const t = url.trim();
  const m = PROFILE_WEB.exec(t) ?? PROFILE_APP.exec(t) ?? PROFILE_PREVIEW.exec(t);
  return m ? { kind: m[1].toLowerCase() as ProfileKind, id: m[2] } : null;
}

export function parseStoryLink(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = WEB.exec(url.trim()) ?? APP.exec(url.trim()) ?? PREVIEW.exec(url.trim());
  return m ? m[1] : null;
}
