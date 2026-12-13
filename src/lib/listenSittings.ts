// Listening record, phone side (see specs 85.1): groups the time a story really plays into SITTINGS.
// A sitting is one stretch of listening to one story. A new sitting starts when more than 30 minutes have passed since that
// story last played (a pause shorter than that keeps the same sitting). Each report says how many seconds the sitting has
// played IN TOTAL, so the server can ignore repeats. Times here only decide the 30 minute gap; the server trusts none of them.

export const SITTING_GAP_MS = 30 * 60 * 1000;
export const REPORT_EVERY_SECONDS = 120;       // send a report about every 2 minutes of playing

export type SittingReport = { storyId: string; sittingId: string; seconds: number };
type Sitting = { sittingId: string; seconds: number; lastPlayedAt: number; reported: number };
export type TrackerSnapshot = Record<string, Sitting>;

export class ListenTracker {
  private byStory = new Map<string, Sitting>();
  constructor(private newId: () => string) {}

  // `playedMs` of real playing has just happened for this story.
  tick(storyId: string, now: number, playedMs: number): void {
    if (!storyId || !(playedMs > 0)) return;
    let s = this.byStory.get(storyId);
    if (!s || now - s.lastPlayedAt > SITTING_GAP_MS) {
      s = { sittingId: this.newId(), seconds: 0, lastPlayedAt: now, reported: 0 };
      this.byStory.set(storyId, s);
    }
    s.seconds += playedMs / 1000;
    s.lastPlayedAt = now;
  }

  // The reports to send now. `force` (pause, leaving the story, going to the background) sends anything new; otherwise only
  // sittings with 2 minutes or more not yet reported. Sittings are marked reported here; the queue keeps them if sending fails.
  collect(force: boolean, now: number): SittingReport[] {
    const out: SittingReport[] = [];
    for (const [storyId, s] of this.byStory) {
      const whole = Math.floor(s.seconds);
      if (whole >= 1 && whole - s.reported >= (force ? 1 : REPORT_EVERY_SECONDS)) {
        out.push({ storyId, sittingId: s.sittingId, seconds: whole });
        s.reported = whole;
      }
      if (now - s.lastPlayedAt > SITTING_GAP_MS && Math.floor(s.seconds) <= s.reported) this.byStory.delete(storyId);   // finished and sent
    }
    return out;
  }

  snapshot(): TrackerSnapshot {
    const o: TrackerSnapshot = {};
    for (const [k, v] of this.byStory) o[k] = { ...v };
    return o;
  }

  restore(snap: unknown): void {
    this.byStory.clear();
    if (!snap || typeof snap !== 'object') return;
    for (const [k, v] of Object.entries(snap as Record<string, any>)) {
      if (v && typeof v.sittingId === 'string' && Number.isFinite(v.seconds) && Number.isFinite(v.lastPlayedAt) && Number.isFinite(v.reported)) {
        this.byStory.set(k, { sittingId: v.sittingId, seconds: v.seconds, lastPlayedAt: v.lastPlayedAt, reported: v.reported });
      }
    }
  }

  clear(): void { this.byStory.clear(); }
}

// A fresh sitting id: letters and digits only, 8 to 40 characters (the server checks this).
export function newSittingId(): string {
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${rand()}${rand()}`.slice(0, 40);
}
