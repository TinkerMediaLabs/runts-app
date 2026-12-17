import { judgeReport, reporterFrom, cleanReason, alertMessage, reminderMessage, shouldHide, reasonsText, HIDE_AFTER_REPORTS, HIDDEN_COMMENT_TEXT, REPORT_HOURLY_LIMIT } from '../../amplify/functions/report-intake/core';

const NOW = Date.parse('2026-12-16T20:00:00.000Z');
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const row = (id: string, commentId: string, minAgo = 0) => ({ id, commentId, createdAt: iso(minAgo) });

describe('judgeReport', () => {
  it('keeps an ordinary report', () => {
    const mine = row('r1', 'c1');
    expect(judgeReport(mine, { userId: 'author' }, 'me', [mine], NOW)).toEqual({ keep: true });
  });
  it('drops a report on a comment that does not exist', () => {
    const mine = row('r1', 'c1');
    expect(judgeReport(mine, null, 'me', [mine], NOW)).toEqual({ keep: false, reason: 'comment_missing' });
  });
  it('drops a report on your own comment', () => {
    const mine = row('r1', 'c1');
    expect(judgeReport(mine, { userId: 'me' }, 'me', [mine], NOW)).toEqual({ keep: false, reason: 'own_comment' });
  });
  it('drops the later of two reports on the same comment, keeps the earlier', () => {
    const first = row('r1', 'c1', 5);
    const second = row('r2', 'c1', 0);
    const rows = [first, second];
    expect(judgeReport(second, { userId: 'a' }, 'me', rows, NOW)).toEqual({ keep: false, reason: 'duplicate' });
    expect(judgeReport(first, { userId: 'a' }, 'me', rows, NOW)).toEqual({ keep: true });
  });
  it('breaks an exact tie by id so exactly one survives', () => {
    const a = row('a', 'c1', 0);
    const b = row('b', 'c1', 0);
    expect(judgeReport(a, { userId: 'x' }, 'me', [a, b], NOW).keep).toBe(true);
    expect(judgeReport(b, { userId: 'x' }, 'me', [a, b], NOW).keep).toBe(false);
  });
  it('drops reports beyond the hourly limit, keeps the first ones', () => {
    const rows = Array.from({ length: REPORT_HOURLY_LIMIT + 1 }, (_, i) => row(`r${String(i).padStart(2, '0')}`, `c${i}`, REPORT_HOURLY_LIMIT - i));
    const last = rows[rows.length - 1];
    expect(judgeReport(last, { userId: 'a' }, 'me', rows, NOW)).toEqual({ keep: false, reason: 'rate_limited' });
    expect(judgeReport(rows[REPORT_HOURLY_LIMIT - 1], { userId: 'a' }, 'me', rows, NOW)).toEqual({ keep: true });
  });
  it('does not count reports older than an hour', () => {
    const old = Array.from({ length: 15 }, (_, i) => row(`o${i}`, `old${i}`, 120 + i));
    const mine = row('new', 'c1', 0);
    expect(judgeReport(mine, { userId: 'a' }, 'me', [...old, mine], NOW)).toEqual({ keep: true });
  });
});

describe('helpers', () => {
  it('takes the reporter from the sign-in owner field', () => {
    expect(reporterFrom('abc-123::someone', 'spoofed')).toBe('abc-123');
    expect(reporterFrom(undefined, 'fallback')).toBe('fallback');
    expect(reporterFrom(undefined, undefined)).toBe('');
  });
  it('limits the reason to the known four', () => {
    expect(cleanReason('spam')).toBe('spam');
    expect(cleanReason('<script>')).toBe('other');
    expect(cleanReason(undefined)).toBe('other');
  });
  it('builds a short alert', () => {
    const m = alertMessage({ reason: 'harassment', commentUserName: 'Sam', commentContent: 'x'.repeat(500) });
    expect(m.subject).toContain('harassment');
    expect(m.body).toContain('Sam');
    expect(m.body.length).toBeLessThan(400);
  });
});

describe('reminderMessage', () => {
  it('stays quiet when nothing is open or the oldest is recent', () => {
    expect(reminderMessage(0, undefined, NOW)).toBeNull();
    expect(reminderMessage(3, iso(60 * 11), NOW)).toBeNull();
  });
  it('reminds once the oldest is 12 hours old', () => {
    const m = reminderMessage(3, iso(60 * 13), NOW)!;
    expect(m.subject).toContain('3 comment reports');
    expect(m.subject).toContain('13h');
    expect(reminderMessage(1, iso(60 * 12), NOW)!.subject).toContain('1 comment report still');
  });
});

describe('auto-hide rules', () => {
  it('hides at the threshold, once', () => {
    expect(HIDE_AFTER_REPORTS).toBe(3);
    expect(shouldHide(2, false)).toBe(false);
    expect(shouldHide(3, false)).toBe(true);
    expect(shouldHide(5, false)).toBe(true);
    expect(shouldHide(5, true)).toBe(false);
  });
  it('lists distinct reasons in order', () => {
    expect(reasonsText(['spam', 'harassment', 'spam', ''])).toBe('harassment, spam');
  });
  it('says when the comment was hidden and how many reported it', () => {
    const m = alertMessage({ reason: 'spam', reportCount: 3, hidden: true, commentContent: 'x' });
    expect(m.subject).toContain('hidden after 3 reports');
    expect(m.body).toContain('hidden from listeners');
    expect(alertMessage({ reason: 'spam' }).subject).not.toContain('hidden');
  });
});
