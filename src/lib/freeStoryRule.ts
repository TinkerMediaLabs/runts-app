// The free story rule as the phone sees it (the server decides; see amplify/functions/free-story/core.ts).
// Pure helpers, no network, so they can be unit tested.
export type FreeStatus = {
  enabled: boolean;                 // the CMS switch 'freeStoryMode'
  slotOpen: boolean;                // they can start a free story now
  activeStoryId: string | null;     // the free story they can still finish
  nextFreeAt: number;               // ms since 1970 on the SERVER clock; 0 = open now
  intervalDays: number;
  skewMs: number;                   // server time minus phone time when this was loaded
};

export const FREE_START_SECONDS = 60;   // a free story counts as started after this much listening

/** Server time now, from the phone clock and the skew measured at load. */
export const serverNow = (s: Pick<FreeStatus, 'skewMs'>, phoneNow = Date.now()) => phoneNow + s.skewMs;

/** Is their slot open, counting a wait that has ended since the status was loaded? */
export function isSlotOpen(s: FreeStatus, phoneNow = Date.now()): boolean {
  return s.slotOpen || (s.nextFreeAt > 0 && serverNow(s, phoneNow) >= s.nextFreeAt);
}

/** Milliseconds until the next free story, 0 when it is open. */
export function msUntilFree(s: FreeStatus, phoneNow = Date.now()): number {
  return isSlotOpen(s, phoneNow) ? 0 : Math.max(0, s.nextFreeAt - serverNow(s, phoneNow));
}

/**
 * Is this story Premium-only for this person right now under the free story rule?
 * Unknown status (not loaded yet) is "not locked": the server is the one that enforces, and refuses with the Premium sheet.
 */
export function isFreeLocked(s: FreeStatus | null | undefined, userIsPremium: boolean, storyId: string | null | undefined, phoneNow = Date.now()): boolean {
  if (!s || !s.enabled || userIsPremium) return false;
  if (storyId && storyId === s.activeStoryId) return false;
  return !isSlotOpen(s, phoneNow);
}

/** "Thursday" style wording for a wait over a day, a clock for under a day: "5 days", "1 day 4 h", "3 h 20 min", "12 min". */
export function formatWait(ms: number): string {
  const min = Math.ceil(ms / 60_000);
  if (min <= 1) return 'less than a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), hh = h % 24;
  return `${d} ${d === 1 ? 'day' : 'days'}${hh ? ` ${hh} h` : ''}`;
}
