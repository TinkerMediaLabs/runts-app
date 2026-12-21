import { buildPortal, MAX_MONTHS, MAX_STORIES_PER_MONTH } from './core';
import { requireMfa } from '../shared/mfa';
import { approvedMonths, payeeIdOfLogin, payeeStoryIds, readCurrent, readLines, readPayee, readPayouts, readStatements, readTitles } from './store';

// A creator reads their OWN earnings. Who they are comes from the verified sign-in (never from the request), through the login
// the admin created (CreatorLogin: sign-in id -> payee). Only approved months are shown, plus this month's listening so far.
export const handler = async (event: any): Promise<string> => {
  const groups: string[] = event.identity?.groups ?? [];
  const sub: string | undefined = event.identity?.sub;
  if (!sub || !groups.includes('creator')) throw new Error('Creators only.');
  await requireMfa(sub);
  const payeeId = await payeeIdOfLogin(sub);
  if (!payeeId) throw new Error('This login is not linked to a payee yet. Contact Runts.');
  const payee = await readPayee(payeeId);
  if (!payee) throw new Error('This login is not linked to a payee yet. Contact Runts.');

  const now = Date.now();
  const currentMonth = new Date(now).toISOString().slice(0, 7);
  const [approved, statements, currentStoryIds, payouts] = await Promise.all([approvedMonths(), readStatements(payeeId), payeeStoryIds(payeeId), readPayouts(payeeId)]);

  const shown = statements.filter(s => approved.has(s.month)).sort((x, y) => (x.month < y.month ? 1 : -1)).slice(0, MAX_MONTHS);
  const pairs = shown.flatMap(s => (s.storyIds ?? []).slice(0, MAX_STORIES_PER_MONTH).map(storyId => ({ month: s.month, storyId })));
  const allStoryIds = [...new Set([...pairs.map(p => p.storyId), ...currentStoryIds])];
  const [lines, info, current] = await Promise.all([readLines(pairs), readTitles(allStoryIds), readCurrent(currentStoryIds, currentMonth)]);

  return JSON.stringify(buildPortal({ payee, approvedMonths: approved, statements, lines, titles: info.titles, goLive: info.goLive, nowMs: now, currentMonth, current, currentStoryIds, payouts }));
};
