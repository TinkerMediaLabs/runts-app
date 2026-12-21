import { Share, Platform } from 'react-native';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { storyShareContent, profileShareContent } from './storyShareContent';
import { SHARE_PREVIEW_URL, APP_SCHEME } from './amplifyConfig';

// The Share button on an author or narrator page: sends just the page link.
export async function shareProfile(kind: 'author' | 'narrator', id: string, name: string | null | undefined): Promise<void> {
  if (!id) return;
  await Share.share(profileShareContent(kind, id, name, Platform.OS, SHARE_PREVIEW_URL ? { url: SHARE_PREVIEW_URL, scheme: APP_SCHEME } : null));
}

// The Share button for a story: sends just its link (see storyShareContent).
export async function shareStory(id: string, title: string | null | undefined): Promise<void> {
  if (!id) return;
  const result = await Share.share(storyShareContent(id, title, Platform.OS, SHARE_PREVIEW_URL ? { url: SHARE_PREVIEW_URL, scheme: APP_SCHEME } : null));
  // Creator Pool: a share counts once per person, story and month. A closed share sheet does not count (iOS says so; Android always
  // reports a share). Never blocks or fails the share: errors, guests and old servers are ignored.
  if (result?.action !== Share.dismissedAction) void logStoryShare(id);
}

async function logStoryShare(storyId: string): Promise<void> {
  try {
    const res = await generateClient<Schema>().mutations.logShare({ storyId });
    if (__DEV__ && (res as any)?.errors?.length) console.warn('logShare errors', JSON.stringify((res as any).errors));
  } catch (e) {
    // the share itself already happened; only developers see why a share was not logged
    if (__DEV__) console.warn('logShare failed', e);
  }
}
