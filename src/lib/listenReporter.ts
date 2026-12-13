// Listening record, phone side, part 2: remembers reports on the phone and sends them to the server (reportListening).
// A report is saved first and removed only once the server has answered, so offline listening, a killed app or a failed
// call loses nothing. Reports are totals per sitting, so sending one twice is harmless.
import { ListenTracker, type SittingReport, type TrackerSnapshot } from './listenSittings';

export const QUEUE_KEY = 'listenQueue';
export const TRACKER_KEY = 'listenTracker';
export const MAX_QUEUED = 100;

export type ListenDeps = {
  // Returns 'done' when the server answered (accepted or refused: do not retry), 'retry' when it could not be reached.
  send: (r: SittingReport) => Promise<'done' | 'retry'>;
  load: (key: string) => Promise<string | null>;
  save: (key: string, value: string) => Promise<void>;
  now: () => number;
  newId: () => string;
};

type Queue = Record<string, { storyId: string; seconds: number }>;   // sittingId -> report

export function createListenReporter(deps: ListenDeps) {
  const tracker = new ListenTracker(deps.newId);
  let queue: Queue = {};
  let loaded = false;
  let sending: Promise<void> | null = null;

  const persist = async () => {
    try {
      await deps.save(QUEUE_KEY, JSON.stringify(queue));
      await deps.save(TRACKER_KEY, JSON.stringify(tracker.snapshot()));
    } catch { /* storage full or unavailable: the in-memory copy still works */ }
  };

  const restore = async () => {
    if (loaded) return;
    loaded = true;
    try {
      const q = JSON.parse((await deps.load(QUEUE_KEY)) ?? '{}');
      if (q && typeof q === 'object') for (const [id, v] of Object.entries<any>(q)) {
        if (v && typeof v.storyId === 'string' && Number.isFinite(v.seconds) && !(id in queue)) queue[id] = { storyId: v.storyId, seconds: v.seconds };
      }
      const t = JSON.parse((await deps.load(TRACKER_KEY)) ?? 'null');
      if (t) tracker.restore(t as TrackerSnapshot);
    } catch { /* unreadable: start clean */ }
  };

  const enqueue = (reports: SittingReport[]) => {
    for (const r of reports) {
      const had = queue[r.sittingId];
      if (!had || r.seconds > had.seconds) queue[r.sittingId] = { storyId: r.storyId, seconds: r.seconds };
    }
    const ids = Object.keys(queue);
    if (ids.length > MAX_QUEUED) for (const id of ids.slice(0, ids.length - MAX_QUEUED)) delete queue[id];   // oldest first
  };

  // One send loop at a time; stops at the first report the server could not be reached for.
  const drain = (): Promise<void> => {
    if (sending) return sending;
    sending = (async () => {
      try {
        for (const id of Object.keys(queue)) {
          const item = queue[id];
          if (!item) continue;
          const sent = { storyId: item.storyId, sittingId: id, seconds: item.seconds };
          const result = await deps.send(sent);
          if (result === 'retry') break;
          // Remove it unless a newer total for the same sitting was queued while this one was being sent.
          if (queue[id] && queue[id].seconds <= sent.seconds) delete queue[id];
        }
      } finally {
        sending = null;
        await persist();
      }
    })();
    return sending;
  };

  return {
    // Real playing happened for this story: call from the player's 10 second timer.
    async track(storyId: string, playedMs: number): Promise<void> {
      await restore();
      tracker.tick(storyId, deps.now(), playedMs);
      const due = tracker.collect(false, deps.now());
      if (due.length) { enqueue(due); await drain(); }
    },
    // Pause, leaving the story, going to the background, app start: send whatever is new or still waiting.
    async flush(): Promise<void> {
      await restore();
      enqueue(tracker.collect(true, deps.now()));
      await persist();
      if (Object.keys(queue).length) await drain();
    },
    // Signed out: nothing waiting belongs to the next person.
    async reset(): Promise<void> {
      queue = {}; tracker.clear(); loaded = true;
      await persist();
    },
    // for tests
    _queue: () => ({ ...queue }),
  };
}
