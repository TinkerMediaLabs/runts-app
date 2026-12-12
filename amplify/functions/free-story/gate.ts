// Decides which audio files a FREE signed-in person may be given links to, under the free story rule (core.ts).
// Pure orchestration over injected reads and writes, so it can be unit tested. Covers, previews and author photos
// are never passed through here; only story audio (stories/audio/) is.
import { AUDIO_PREFIX } from '../audio-links/premium';
import { decideAccess, startRecord, type FreeRecord } from './core';

export type GateDeps = {
  now: number;
  intervalDays: number;
  readRecord: () => Promise<FreeRecord>;
  // Writes the new record only if the stored one is still `prev` (so two phones cannot both start a story). false = lost the race.
  writeStart: (next: NonNullable<FreeRecord>, prev: FreeRecord) => Promise<boolean>;
  storyAudio: (storyId: string) => Promise<{ audioUri?: unknown; live?: unknown } | null>;
};

export type GateResult = { paths: string[]; started: string | null; locked: string[] };

const isTrue = (v: unknown) => v === true || v === 'true';

/**
 * `startStoryId` is set only when the person pressed play on that story. A request that merely asks for links
 * (a download list, a prefetch) never uses up the free slot: it gets the active free story and nothing else.
 */
export async function gateFreeAudio(paths: string[], startStoryId: string | undefined, deps: GateDeps): Promise<GateResult> {
  const audio = paths.filter(p => p.startsWith(AUDIO_PREFIX));
  if (!audio.length) return { paths, started: null, locked: [] };

  const record = await deps.readRecord();
  const allowed = new Set<string>();
  const locked: string[] = [];
  let started: string | null = null;
  let startable: string | null = null;

  for (const p of audio) {
    const access = decideAccess(record, p, deps.now, deps.intervalDays);
    if (access.kind === 'active') allowed.add(p);
    else if (access.kind === 'start' && startStoryId && audio.length === 1) startable = p;
    else locked.push(p);
  }

  if (startable && startStoryId) {
    const story = await deps.storyAudio(startStoryId);
    if (story && isTrue(story.live) && story.audioUri === startable
        && await deps.writeStart(startRecord(record, startStoryId, startable, deps.now), record)) {
      allowed.add(startable);
      started = startStoryId;
    } else {
      locked.push(startable);
    }
  }

  return { paths: paths.filter(p => !p.startsWith(AUDIO_PREFIX) || allowed.has(p)), started, locked };
}
