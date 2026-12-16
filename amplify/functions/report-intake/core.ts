// Rules for a comment report that has just been written (functions/report-intake). Pure, so they can be tested.
// The device writes the report row itself, so everything in it is untrusted: this decides whether to keep it.

export const REPORT_HOURLY_LIMIT = 10;
export const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'other'];

export type ReporterRow = { id: string; commentId: string; createdAt: string };
export type Verdict = { keep: true } | { keep: false; reason: 'comment_missing' | 'own_comment' | 'duplicate' | 'rate_limited' };

const before = (a: ReporterRow, b: ReporterRow) => (a.createdAt < b.createdAt ? true : a.createdAt > b.createdAt ? false : a.id < b.id);

// `mine` is the report just written (createdAt already set to server time). `rows` is everything the same reporter
// has, including `mine`. When two copies arrive together the earlier one (then the smaller id) is kept.
export function judgeReport(
  mine: ReporterRow,
  comment: { userId?: string } | null,
  reporterId: string,
  rows: ReporterRow[],
  nowMs: number,
): Verdict {
  if (!comment) return { keep: false, reason: 'comment_missing' };
  if (comment.userId && comment.userId === reporterId) return { keep: false, reason: 'own_comment' };
  if (rows.some(r => r.id !== mine.id && r.commentId === mine.commentId && before(r, mine))) return { keep: false, reason: 'duplicate' };
  const since = nowMs - 60 * 60 * 1000;
  const recent = rows
    .filter(r => r.id === mine.id || Date.parse(r.createdAt) >= since)
    .sort((a, b) => (before(a, b) ? -1 : 1));
  if (recent.findIndex(r => r.id === mine.id) >= REPORT_HOURLY_LIMIT) return { keep: false, reason: 'rate_limited' };
  return { keep: true };
}

// "sub::username" is how the data API records who created a row; the sub is the person's id.
export function reporterFrom(owner: unknown, fallback: unknown): string {
  const fromOwner = typeof owner === 'string' ? owner.split('::')[0] : '';
  return fromOwner || (typeof fallback === 'string' ? fallback : '');
}

export function cleanReason(reason: unknown): string {
  return REPORT_REASONS.includes(String(reason)) ? String(reason) : 'other';
}

export function alertMessage(r: { reason: string; commentUserName?: string; commentContent?: string }): { subject: string; body: string } {
  const snippet = (r.commentContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return {
    subject: `Runts: comment reported (${r.reason})`,
    body: [
      `A comment was reported as "${r.reason}".`,
      `Commenter: ${r.commentUserName || 'unknown'}`,
      `Comment: ${snippet || '(no text saved)'}`,
      '',
      'Review it on the Reports page in the CMS.',
    ].join('\n'),
  };
}

export const REMINDER_AFTER_HOURS = 12;

// Null when nothing needs a reminder.
export function reminderMessage(count: number, oldestIso: string | undefined, nowMs: number): { subject: string; body: string } | null {
  if (!count || !oldestIso) return null;
  const hours = (nowMs - Date.parse(oldestIso)) / 3_600_000;
  if (!Number.isFinite(hours) || hours < REMINDER_AFTER_HOURS) return null;
  const h = Math.floor(hours);
  return {
    subject: `Runts: ${count} comment report${count === 1 ? '' : 's'} still open (oldest ${h}h)`,
    body: `${count} reported comment${count === 1 ? ' is' : 's are'} waiting for review. The oldest has been open ${h} hours.\n\nReview them on the Reports page in the CMS.`,
  };
}
