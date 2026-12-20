// Scheduled publishing: pure rules (no AWS here, so they can be tested). See specs sections 102 and 102d.

export const RELEASE_TIME_ZONE = 'America/Chicago';
// Release slots, local time: Sunday 7 pm and Thursday 7 pm (0 = Sunday ... 6 = Saturday).
export const RELEASE_SLOTS: Array<{ day: number; hour: number }> = [
  { day: 0, hour: 19 },
  { day: 4, hour: 19 },
];

/** The UTC instant of a wall-clock time in US Central (handles daylight saving). */
export function centralToUtc(y: number, m: number, d: number, hour: number): Date {
  for (const offset of [5, 6]) {
    const t = new Date(Date.UTC(y, m - 1, d, hour + offset));
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: RELEASE_TIME_ZONE, hour: 'numeric', hourCycle: 'h23', day: 'numeric' }).formatToParts(t);
    const h = Number(parts.find(p => p.type === 'hour')?.value);
    const dd = Number(parts.find(p => p.type === 'day')?.value);
    if (h === hour && dd === d) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, hour + 6));
}

/** The next `count` release times strictly after `from`, earliest first (ISO strings, UTC). */
export function nextSlots(from: Date, count: number, slots = RELEASE_SLOTS): string[] {
  const out: string[] = [];
  const start = new Date(from.getTime() - 24 * 3600 * 1000);
  for (let i = 0; i < 400 && out.length < count; i++) {
    const probe = new Date(start.getTime() + i * 24 * 3600 * 1000);
    const f = new Intl.DateTimeFormat('en-US', { timeZone: RELEASE_TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(probe);
    const get = (t: string) => f.find(p => p.type === t)?.value ?? '';
    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    for (const s of slots) {
      if (s.day !== dow) continue;
      const at = centralToUtc(Number(get('year')), Number(get('month')), Number(get('day')), s.hour);
      if (at.getTime() > from.getTime() && !out.includes(at.toISOString())) out.push(at.toISOString());
    }
  }
  return out.sort().slice(0, count);
}

export type StoryForRelease = {
  id?: string; title?: string; audioUri?: string; imageUri?: string; authorId?: string; primaryTagId?: string;
  duration?: number; live?: string; liveAt?: string; publishedYear?: number;
};

/** What is missing before a story may go live (empty list = ready). Same bar as a hand publish plus the basics the app needs. */
export function readinessProblems(s: StoryForRelease | undefined): string[] {
  if (!s) return ['story not found'];
  const p: string[] = [];
  if (!s.title) p.push('no title');
  if (!s.audioUri) p.push('no audio');
  if (!s.imageUri) p.push('no cover');
  if (!s.authorId) p.push('no author');
  if (!s.primaryTagId) p.push('no primary tag');
  if (!s.duration || s.duration <= 0) p.push('no duration');
  return p;
}

/** The fields that make a story live at `goLiveAt` (ISO UTC). publishedYear is kept when the CMS set it by hand (classics). */
export function livePatch(s: StoryForRelease, goLiveAt: string) {
  return {
    live: 'true',
    liveAt: goLiveAt,
    publishedAt: goLiveAt,
    publishedYear: s.publishedYear && Number.isFinite(s.publishedYear) ? s.publishedYear : new Date(goLiveAt).getUTCFullYear(),
  };
}

/** The 28-day window of a story starts at liveAt; stories live before liveAt existed fall back to publishedAt. */
export function windowStart(s: { liveAt?: string; publishedAt?: string }): string | undefined {
  return s.liveAt || s.publishedAt;
}

export function isDue(goLiveAt: string, now: Date): boolean {
  const t = Date.parse(goLiveAt);
  return Number.isFinite(t) && t <= now.getTime();
}
