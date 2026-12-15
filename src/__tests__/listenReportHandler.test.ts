jest.mock('../../amplify/functions/listen-report/store', () => ({
  readMonth: jest.fn(), writeMonth: jest.fn(), readDayUsed: jest.fn(), addDaySeconds: jest.fn(), isLiveStory: jest.fn(),
}));
import * as store from '../../amplify/functions/listen-report/store';
import { handler } from '../../amplify/functions/listen-report/handler';

const s = store as jest.Mocked<typeof store>;
const ev = (args: any, sub: string | null = 'user-1') => ({ identity: sub ? { sub } : undefined, arguments: args });
const good = { storyId: 'story1', sittingId: 'sitting-0001', seconds: 120 };

beforeEach(() => {
  process.env.LISTEN_MONTH_TABLE_NAME = 'm'; process.env.LISTEN_DAY_TABLE_NAME = 'd'; process.env.STORY_TABLE_NAME = 's';
  jest.resetAllMocks();
  s.isLiveStory.mockResolvedValue(true);
  s.readMonth.mockResolvedValue(null);
  s.readDayUsed.mockResolvedValue(0);
  s.writeMonth.mockResolvedValue(true);
  s.addDaySeconds.mockResolvedValue(undefined);
});

describe('reportListening handler', () => {
  it('accepts a report, writes the month row and adds to the day budget', async () => {
    expect(await handler(ev(good))).toBe(true);
    const [table, id, who, row, prev] = s.writeMonth.mock.calls[0] as any[];
    expect(table).toBe('m');
    expect(id).toMatch(/^user-1#story1#\d{4}-\d{2}$/);
    expect(who).toMatchObject({ userId: 'user-1', storyId: 'story1' });
    expect(row.sittings).toEqual({ 'sitting-0001': 120 });
    expect(prev).toBeNull();
    expect(s.addDaySeconds).toHaveBeenCalledWith('d', expect.stringMatching(/^user-1#\d{4}-\d{2}-\d{2}$/), 120, expect.any(Number));
  });
  it('uses the signed-in person, not anything in the request', async () => {
    await handler(ev({ ...good, userId: 'someone-else' }));
    expect((s.writeMonth.mock.calls[0] as any[])[2].userId).toBe('user-1');
  });
  it('refuses when not signed in', async () => {
    await expect(handler(ev(good, null))).rejects.toThrow('Not signed in');
    expect(s.writeMonth).not.toHaveBeenCalled();
  });
  it('refuses a story that is not live, or a bad story id, without writing', async () => {
    s.isLiveStory.mockResolvedValue(false);
    expect(await handler(ev(good))).toBe(false);
    expect(await handler(ev({ ...good, storyId: 'bad id!' }))).toBe(false);
    expect(s.writeMonth).not.toHaveBeenCalled();
  });
  it('refuses bad numbers without writing', async () => {
    expect(await handler(ev({ ...good, seconds: 0 }))).toBe(false);
    expect(await handler(ev({ ...good, sittingId: 'x' }))).toBe(false);
    expect(s.writeMonth).not.toHaveBeenCalled();
  });
  it('a repeat adds nothing and writes nothing, but is accepted', async () => {
    s.readMonth.mockResolvedValue({ row: { sittings: { 'sitting-0001': 120 }, totalSeconds: 120 }, version: 1 });
    expect(await handler(ev(good))).toBe(true);
    expect(s.writeMonth).not.toHaveBeenCalled();
    expect(s.addDaySeconds).not.toHaveBeenCalled();
  });
  it('reads again and folds the report in when another report wrote first', async () => {
    s.writeMonth.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    s.readMonth.mockResolvedValueOnce(null).mockResolvedValueOnce({ row: { sittings: { 'sitting-0002': 60 }, totalSeconds: 60 }, version: 1 });
    expect(await handler(ev(good))).toBe(true);
    expect(s.writeMonth).toHaveBeenCalledTimes(2);
    expect((s.writeMonth.mock.calls[1] as any[])[3].totalSeconds).toBe(180);
    expect(s.addDaySeconds).toHaveBeenCalledTimes(1);          // the day budget is charged once, for the write that won
  });
  it('gives up (false) after repeated lost races, charging nothing', async () => {
    s.writeMonth.mockResolvedValue(false);
    expect(await handler(ev(good))).toBe(false);
    expect(s.addDaySeconds).not.toHaveBeenCalled();
  });
  it('refuses when the day is full', async () => {
    s.readDayUsed.mockResolvedValue(16 * 3600);
    expect(await handler(ev(good))).toBe(false);
    expect(s.writeMonth).not.toHaveBeenCalled();
  });
});
