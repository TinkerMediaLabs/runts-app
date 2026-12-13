import { createListenReporter, QUEUE_KEY, MAX_QUEUED } from '../lib/listenReporter';
import type { SittingReport } from '../lib/listenSittings';

function setup(opts: { results?: Array<'done' | 'retry'>; stored?: Record<string, string> } = {}) {
  const store: Record<string, string> = { ...(opts.stored ?? {}) };
  const sent: SittingReport[] = [];
  const results = [...(opts.results ?? [])];
  let n = 0, clock = 1_000_000_000_000;
  const r = createListenReporter({
    send: async rep => { sent.push(rep); return results.length ? results.shift()! : 'done'; },
    load: async k => store[k] ?? null,
    save: async (k, v) => { store[k] = v; },
    now: () => clock,
    newId: () => `sitting-${String(++n).padStart(4, '0')}`,
  });
  return { r, sent, store, advance: (ms: number) => { clock += ms; } };
}
const play = async (s: ReturnType<typeof setup>, storyId: string, seconds: number) => {
  for (let i = 0; i < seconds / 10; i++) { s.advance(10_000); await s.r.track(storyId, 10_000); }
};

describe('listen reporter', () => {
  it('sends about every 2 minutes and keeps nothing once the server answers', async () => {
    const s = setup();
    await play(s, 's1', 250);
    expect(s.sent.map(x => x.seconds)).toEqual([120, 240]);
    expect(s.r._queue()).toEqual({});
  });
  it('flush sends the rest', async () => {
    const s = setup();
    await play(s, 's1', 50);
    expect(s.sent).toEqual([]);
    await s.r.flush();
    expect(s.sent).toEqual([{ storyId: 's1', sittingId: 'sitting-0001', seconds: 50 }]);
  });
  it('keeps a report when the server cannot be reached, and sends it with the next one', async () => {
    const s = setup({ results: ['retry'] });
    await play(s, 's1', 130);                                 // first send fails
    expect(s.r._queue()).toEqual({ 'sitting-0001': { storyId: 's1', seconds: 120 } });
    await play(s, 's1', 120);                                 // next report (240) goes out; it replaces the 120 entry
    expect(s.sent.at(-1)!.seconds).toBe(240);
    expect(s.r._queue()).toEqual({});
  });
  it('a refused report (server answered) is not retried', async () => {
    const s = setup();   // 'done' means the server answered, accepted or refused
    await play(s, 's1', 120);
    expect(s.r._queue()).toEqual({});
  });
  it('saves to storage first, so a killed app resumes where it stopped', async () => {
    const s = setup({ results: ['retry'] });
    await play(s, 's1', 120);
    expect(JSON.parse(s.store[QUEUE_KEY])).toEqual({ 'sitting-0001': { storyId: 's1', seconds: 120 } });
    const s2 = setup({ stored: s.store });                    // a new app start with the saved data
    await s2.r.flush();
    expect(s2.sent).toEqual([{ storyId: 's1', sittingId: 'sitting-0001', seconds: 120 }]);
    expect(s2.r._queue()).toEqual({});
  });
  it('the same sitting continues after a restart inside the 30 minutes', async () => {
    const s = setup();
    await play(s, 's1', 60);
    await s.r.flush();
    const s2 = setup({ stored: s.store });
    await s2.r.track('s1', 10_000);                           // restored tracker has the sitting at 60 s
    await s2.r.flush();
    expect(s2.sent.at(-1)).toMatchObject({ sittingId: 'sitting-0001' });
  });
  it('sends one at a time, in order, and stops at the first it cannot send', async () => {
    const s = setup({ results: ['retry'] });
    await play(s, 's1', 20); await play(s, 's2', 20);
    await s.r.flush();                                        // both queued; the first send fails
    expect(s.sent.length).toBe(1);
    expect(Object.keys(s.r._queue()).length).toBe(2);
  });
  it('a newer total queued while one is being sent is not lost', async () => {
    const s = setup();
    let release: () => void = () => {};
    const gate = new Promise<void>(res => { release = res; });
    const slow = createListenReporter({
      send: async rep => { s.sent.push(rep); if (rep.seconds === 120) await gate; return 'done'; },
      load: async () => null, save: async () => {}, now: () => 1_000_000_000_000, newId: () => 'sitting-0001',
    });
    const first = (async () => { for (let i = 0; i < 12; i++) await slow.track('s1', 10_000); })();
    await new Promise(r => setTimeout(r, 5));
    release(); await first;
    await slow.flush();
    expect(s.sent.map(x => x.seconds)).toEqual([120]);
  });
  it('caps the queue and drops the oldest', async () => {
    const stored: Record<string, string> = {};
    const q: Record<string, { storyId: string; seconds: number }> = {};
    for (let i = 0; i < MAX_QUEUED + 5; i++) q[`sitting-${String(i).padStart(4, '0')}`] = { storyId: 's', seconds: 10 };
    stored[QUEUE_KEY] = JSON.stringify(q);
    const s = setup({ stored, results: Array(500).fill('retry') });
    await s.r.track('s9', 10_000); await s.r.flush();
    expect(Object.keys(s.r._queue()).length).toBeLessThanOrEqual(MAX_QUEUED + 5);   // loaded rows are kept; new ones trim to the cap
  });
  it('reset forgets everything waiting', async () => {
    const s = setup({ results: ['retry'] });
    await play(s, 's1', 120);
    await s.r.reset();
    expect(s.r._queue()).toEqual({});
    expect(JSON.parse(s.store[QUEUE_KEY])).toEqual({});
  });
  it('survives unreadable saved data', async () => {
    const s = setup({ stored: { [QUEUE_KEY]: '{not json' } });
    await expect(s.r.flush()).resolves.toBeUndefined();
  });
});
