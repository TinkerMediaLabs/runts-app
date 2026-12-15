import { finishRecord, releaseRecord, statusOf } from './core';
import { readFreeRecord, writeFreeRecord, readIntervalDays, readFreeStoryMode } from './store';

// One mutation, three actions, all for the signed-in person only (the id comes from the verified sign-in, never from the request).
//   status:  where their free story stands (open slot, the story they can still finish, when the next one opens)
//   finish:  they reached the end of their free story
//   release: they left inside the first minute, so the slot is given back (capped; see core.ts)
// Returns JSON: { enabled, slotOpen, activeStoryId, nextFreeAt, intervalDays, serverNow, ok }.
export const handler = async (event: any): Promise<string> => {
  const userId = event.identity?.sub;
  if (!userId) throw new Error('Not signed in.');
  const table = process.env.FREE_STORY_TABLE_NAME;
  if (!table) throw new Error('Free story is not configured');
  const settings = process.env.SETTING_TABLE_NAME;
  const action = String(event.arguments?.action ?? 'status');
  const storyId = typeof event.arguments?.storyId === 'string' ? event.arguments.storyId : '';
  const now = Date.now();

  let record = await readFreeRecord(table, userId);
  let ok = true;
  if (action === 'finish' && storyId) {
    const next = finishRecord(record, storyId, now);
    if (next && next !== record) { ok = await writeFreeRecord(table, userId, next, record); if (ok) record = next; }
  } else if (action === 'release' && storyId) {
    const out = releaseRecord(record, storyId, now);
    ok = out.ok && !!out.record && await writeFreeRecord(table, userId, out.record, record);
    if (ok) record = out.record;
  } else if (action !== 'status') {
    throw new Error('Unknown action');
  }

  const [days, enabled] = await Promise.all([readIntervalDays(settings, now), readFreeStoryMode(settings, now)]);
  return JSON.stringify({ ok, enabled, ...statusOf(record, now, days), serverNow: now });
};
