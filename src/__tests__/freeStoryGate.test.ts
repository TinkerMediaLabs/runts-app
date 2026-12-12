import { gateFreeAudio } from '../../amplify/functions/free-story/gate';
import { DAY_MS, startRecord, type FreeRecord } from '../../amplify/functions/free-story/core';

const T0 = 1_800_000_000_000;
const A = 'stories/audio/a.mp3';
const B = 'stories/audio/b.mp3';
const COVER = 'stories/covers/a.jpg';

function deps(record: FreeRecord, now = T0, writeOk = true) {
  const writes: any[] = [];
  return {
    writes,
    d: {
      now, intervalDays: 5,
      readRecord: async () => record,
      writeStart: async (next: any) => { writes.push(next); return writeOk; },
      storyAudio: async (id: string) => (id === 'sA' ? { audioUri: A, live: true } : id === 'sB' ? { audioUri: B, live: 'true' } : id === 'dead' ? { audioUri: B, live: false } : null),
    },
  };
}

describe('gateFreeAudio', () => {
  it('passes covers and previews through untouched', async () => {
    const { d } = deps(null);
    const out = await gateFreeAudio([COVER], undefined, d);
    expect(out.paths).toEqual([COVER]);
  });
  it('a request that only asks for links never uses the slot', async () => {
    const { d, writes } = deps(null);
    const out = await gateFreeAudio([A], undefined, d);
    expect(out.paths).toEqual([]);
    expect(out.locked).toEqual([A]);
    expect(writes).toHaveLength(0);
  });
  it('pressing play on a story with the slot open starts it', async () => {
    const { d, writes } = deps(null);
    const out = await gateFreeAudio([COVER, A], 'sA', d);
    expect(out.paths).toEqual([COVER, A]);
    expect(out.started).toBe('sA');
    expect(writes[0]).toMatchObject({ storyId: 'sA', audioPath: A, startedAt: T0 });
  });
  it('the start must match the story named: a different file is refused', async () => {
    const { d, writes } = deps(null);
    const out = await gateFreeAudio([B], 'sA', d);
    expect(out.paths).toEqual([]);
    expect(writes).toHaveLength(0);
  });
  it('a story that is not live cannot be started', async () => {
    const { d } = deps(null);
    expect((await gateFreeAudio([B], 'dead', d)).paths).toEqual([]);
  });
  it('never starts from a batch of several audio files', async () => {
    const { d, writes } = deps(null);
    const out = await gateFreeAudio([A, B], 'sA', d);
    expect(out.paths).toEqual([]);
    expect(writes).toHaveLength(0);
  });
  it('their active free story is signed without a new start', async () => {
    const rec = startRecord(null, 'sA', A, T0 - DAY_MS);
    const { d, writes } = deps(rec, T0);
    const out = await gateFreeAudio([A, B], undefined, d);
    expect(out.paths).toEqual([A]);
    expect(out.locked).toEqual([B]);
    expect(writes).toHaveLength(0);
  });
  it('during the wait a different story stays locked even when they press play', async () => {
    const rec = startRecord(null, 'sA', A, T0 - DAY_MS);
    const { d, writes } = deps(rec, T0);
    const out = await gateFreeAudio([B], 'sB', d);
    expect(out.paths).toEqual([]);
    expect(writes).toHaveLength(0);
  });
  it('after the wait the next story can be started', async () => {
    const rec = startRecord(null, 'sA', A, T0 - 5 * DAY_MS);
    const { d, writes } = deps(rec, T0);
    const out = await gateFreeAudio([B], 'sB', d);
    expect(out.paths).toEqual([B]);
    expect(writes[0]).toMatchObject({ storyId: 'sB', startedAt: T0 });
  });
  it('loses a race cleanly: nothing is signed', async () => {
    const { d } = deps(null, T0, false);
    const out = await gateFreeAudio([A], 'sA', d);
    expect(out.paths).toEqual([]);
    expect(out.started).toBeNull();
  });
});
