// The car's listening, as the server can see it (specs section 87). While a story plays from the car the player library posts a
// "tick" every 15 seconds: which story, where the playback is, and the device clock. It does not say how long the person
// listened, so the server works that out from two ticks in a row. Pure logic with no storage, so it can be tested.
//
// Credit between two ticks = the SMALLER of the time that passed and the distance the playback moved forward:
//   normal listening        time = distance                       -> full credit
//   paused in between       time is long, distance is 15 s        -> 15 s, not the pause
//   skipped ahead or back   distance is huge or negative          -> at most the time that passed, or nothing
//   a lost tick             both cover the gap                    -> full credit (self-healing)
//   faster speed (1.5x)     distance is bigger than time          -> wall-clock time, like the phone
// The first tick of a sitting credits nothing (conservative; at most 15 s per sitting is not counted).
// A new sitting starts when more than 30 minutes have passed since the last tick of that story, like on the phone.

export const SITTING_GAP_MS = 30 * 60 * 1000;
export const TICK_NOMINAL_SECONDS = 15;          // App.tsx: progressSync.intervalSeconds
export const FLUSH_EVERY_SECONDS = 60;           // send to the listening record about once a minute, not on every tick
export const MAX_TICK_CREDIT_SECONDS = 30 * 60;

export type CarState = { lastTs: number; lastPos: number; sittingId: string; seconds: number; reported: number };
export type TickInput = { ts: number; position: number };
export type TickResult = {
  state: CarState | null;                         // what to store (when `save`)
  save: boolean;
  report: { sittingId: string; seconds: number } | null;   // a sitting total to send to the listening record
};

const ignore = (prev: CarState | null): TickResult => ({ state: prev, save: false, report: null });

// `force`: the story is ending, so send whatever has not been sent yet.
export function applyTick(prev: CarState | null, tick: TickInput, newId: () => string, force = false): TickResult {
  const { ts, position } = tick;
  if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(position) || position < 0) return ignore(prev);
  if (prev && ts <= prev.lastTs) return ignore(prev);                 // a repeat or a late tick: already covered

  if (!prev || ts - prev.lastTs > SITTING_GAP_MS) {
    // A new sitting. Send what the old one had not sent yet.
    const oldWhole = prev ? Math.floor(prev.seconds) : 0;
    const flushOld = prev && oldWhole > prev.reported ? { sittingId: prev.sittingId, seconds: oldWhole } : null;
    return { state: { lastTs: ts, lastPos: position, sittingId: newId(), seconds: 0, reported: 0 }, save: true, report: flushOld };
  }

  const dTs = (ts - prev.lastTs) / 1000;
  const dPos = position - prev.lastPos;
  const credit = dPos > 0 ? Math.min(dTs, dPos, MAX_TICK_CREDIT_SECONDS) : 0;
  const seconds = prev.seconds + credit;
  const whole = Math.floor(seconds);
  const unsent = whole - prev.reported;
  const partialInterval = dTs < TICK_NOMINAL_SECONDS * 0.8;           // the library's last tick when playback pauses or stops
  const flush = unsent >= 1 && (unsent >= FLUSH_EVERY_SECONDS || partialInterval || force);
  return {
    state: { lastTs: ts, lastPos: position, sittingId: prev.sittingId, seconds, reported: flush ? whole : prev.reported },
    save: true,
    report: flush ? { sittingId: prev.sittingId, seconds: whole } : null,
  };
}
