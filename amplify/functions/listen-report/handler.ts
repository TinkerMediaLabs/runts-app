import { applyReport, dayOf, dayRowId, monthOf, monthRowId } from './core';
import { addDaySeconds, isLiveStory, readDayUsed, readMonth, writeMonth } from './store';

// reportListening: the app says "this sitting of this story has now played `seconds` in total" (see core.ts, specs 85.1).
// The person comes from the verified sign-in, never from the request. Returns true when the report was accepted (including a
// harmless repeat) and false when it was refused (bad numbers, story not live, a limit reached), so the app can stop retrying.
const TRIES = 4;
const DAY_ROW_LIFETIME_SECONDS = 3 * 24 * 3600;

export const handler = async (event: any): Promise<boolean> => {
  const userId = event.identity?.sub;
  if (!userId) throw new Error('Not signed in.');
  const monthTable = process.env.LISTEN_MONTH_TABLE_NAME;
  const dayTable = process.env.LISTEN_DAY_TABLE_NAME;
  const storyTable = process.env.STORY_TABLE_NAME;
  if (!monthTable || !dayTable || !storyTable) throw new Error('Listening record is not configured');

  const storyId = event.arguments?.storyId;
  if (typeof storyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(storyId)) return false;
  const report = { sittingId: event.arguments?.sittingId, seconds: event.arguments?.seconds };

  const now = Date.now();
  if (!(await isLiveStory(storyTable, storyId, now))) return false;

  const month = monthOf(now);
  const id = monthRowId(userId, storyId, month);
  const dayId = dayRowId(userId, dayOf(now));

  for (let attempt = 0; attempt < TRIES; attempt++) {
    const [prev, dayUsed] = await Promise.all([readMonth(monthTable, id), readDayUsed(dayTable, dayId)]);
    const out = applyReport(prev?.row ?? null, report, dayUsed);
    if (!out.ok) return false;
    if (out.added === 0) return true;                       // nothing new: a repeat or an older report
    const won = await writeMonth(monthTable, id, { userId, storyId, month }, out.row, prev, new Date(now).toISOString());
    if (won) {
      await addDaySeconds(dayTable, dayId, out.added, Math.floor(now / 1000) + DAY_ROW_LIFETIME_SECONDS);
      return true;
    }
    // another report for the same story landed first: read again and fold this one in on top
  }
  return false;
};
