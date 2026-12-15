import { applyReport, dayOf, dayRowId, monthOf, monthRowId } from './core';
import { addDaySeconds, isLiveStory, readDayUsed, readMonth, writeMonth } from './store';

// Records one sitting report in the listening record. Used by the reportListening mutation (the phone) and by car-progress
// (the car), so both go through the same rules and limits (see core.ts, specs 85.1 and 87).
// Returns true when the report was accepted (including a harmless repeat) and false when it was refused (bad numbers, story
// not live, a limit reached).
export type RecordTables = { month: string; day: string; story: string };
export type ListenInput = { userId: string; storyId: string; sittingId: unknown; seconds: unknown; now: number };

const TRIES = 4;
const DAY_ROW_LIFETIME_SECONDS = 3 * 24 * 3600;

export async function recordListening(tables: RecordTables, a: ListenInput): Promise<boolean> {
  if (typeof a.storyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(a.storyId)) return false;
  if (!(await isLiveStory(tables.story, a.storyId, a.now))) return false;

  const report = { sittingId: a.sittingId, seconds: a.seconds };
  const month = monthOf(a.now);
  const id = monthRowId(a.userId, a.storyId, month);
  const dayId = dayRowId(a.userId, dayOf(a.now));

  for (let attempt = 0; attempt < TRIES; attempt++) {
    const [prev, dayUsed] = await Promise.all([readMonth(tables.month, id), readDayUsed(tables.day, dayId)]);
    const out = applyReport(prev?.row ?? null, report, dayUsed);
    if (!out.ok) return false;
    if (out.added === 0) return true;                       // nothing new: a repeat or an older report
    const won = await writeMonth(tables.month, id, { userId: a.userId, storyId: a.storyId, month }, out.row, prev, new Date(a.now).toISOString());
    if (won) {
      await addDaySeconds(tables.day, dayId, out.added, Math.floor(a.now / 1000) + DAY_ROW_LIFETIME_SECONDS);
      return true;
    }
    // another report for the same story landed first: read again and fold this one in on top
  }
  return false;
}
