import { isFreeLocked, isSlotOpen, msUntilFree, formatWait, type FreeStatus } from '../lib/freeStoryRule';
import { storyBlock } from '../lib/storyAccess';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const base: FreeStatus = { enabled: true, slotOpen: false, activeStoryId: 's1', nextFreeAt: NOW + 3 * DAY, intervalDays: 5, skewMs: 0 };

describe('isFreeLocked', () => {
  it('is off when the rule is off, the status is unknown, or the person has Premium', () => {
    expect(isFreeLocked({ ...base, enabled: false }, false, 's2', NOW)).toBe(false);
    expect(isFreeLocked(null, false, 's2', NOW)).toBe(false);
    expect(isFreeLocked(base, true, 's2', NOW)).toBe(false);
  });
  it('their free story is open, every other story is locked during the wait', () => {
    expect(isFreeLocked(base, false, 's1', NOW)).toBe(false);
    expect(isFreeLocked(base, false, 's2', NOW)).toBe(true);
  });
  it('nothing is locked while their slot is open', () => {
    expect(isFreeLocked({ ...base, slotOpen: true, nextFreeAt: 0, activeStoryId: null }, false, 's2', NOW)).toBe(false);
  });
  it('the wait ending unlocks without a new request', () => {
    expect(isFreeLocked(base, false, 's2', NOW + 3 * DAY - 1)).toBe(true);
    expect(isFreeLocked(base, false, 's2', NOW + 3 * DAY)).toBe(false);
  });
  it('uses the server clock, not the phone clock', () => {
    const skewed = { ...base, skewMs: -2 * DAY };            // phone is 2 days ahead of the server
    expect(isSlotOpen(skewed, NOW + 3 * DAY)).toBe(false);
    expect(msUntilFree(skewed, NOW + DAY)).toBe(4 * DAY);   // phone NOW+1d is server NOW-1d, and the unlock is at NOW+3d
  });
});

describe('formatWait', () => {
  it('reads as days, hours or minutes', () => {
    expect(formatWait(5 * DAY)).toBe('5 days');
    expect(formatWait(DAY + 4 * 3_600_000)).toBe('1 day 4 h');
    expect(formatWait(3 * 3_600_000 + 20 * 60_000)).toBe('3 h 20 min');
    expect(formatWait(12 * 60_000)).toBe('12 min');
    expect(formatWait(20_000)).toBe('less than a minute');
  });
});

describe('storyBlock with the free story rule', () => {
  it('replaces the per-story Premium flag', () => {
    expect(storyBlock({ id: 's2', isPremium: false }, false, false, false, base)).toBe('premium');
    expect(storyBlock({ id: 's1', isPremium: true }, true, false, false, base)).toBeNull();
  });
  it('keeps the old rule when the switch is off', () => {
    expect(storyBlock({ id: 's2', isPremium: false }, false, false, false, { ...base, enabled: false })).toBeNull();
    expect(storyBlock({ id: 's2', isPremium: true }, false, false, false, { ...base, enabled: false })).toBe('premium');
  });
  it('Premium listeners and erotic rules are unchanged', () => {
    expect(storyBlock({ id: 's2' }, false, true, false, base)).toBeNull();
    expect(storyBlock({ id: 's2', isErotic: 'true' }, false, false, false, base)).toBe('erotic');
  });
});
