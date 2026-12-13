import {
  applyReport, emptyRow, qualifiedSittings, qualifyingSeconds, monthOf, dayOf, monthRowId, dayRowId,
  MAX_DAY_SECONDS, MAX_SITTING_SECONDS, MAX_SITTINGS_PER_STORY_MONTH, monthExpiry,
} from '../../amplify/functions/listen-report/core';

const rep = (sittingId: any, seconds: any) => ({ sittingId, seconds });
const ok = (r: any) => { expect(r.ok).toBe(true); return r; };

describe('applyReport', () => {
  it('records a first report', () => {
    const r = ok(applyReport(null, rep('sitting-0001', 120), 0));
    expect(r.row).toEqual({ sittings: { 'sitting-0001': 120 }, totalSeconds: 120 });
    expect(r.added).toBe(120);
  });
  it('is idempotent: a resend or an older report adds nothing', () => {
    const first = ok(applyReport(null, rep('sitting-0001', 240), 0));
    const again = ok(applyReport(first.row, rep('sitting-0001', 240), 240));
    const older = ok(applyReport(first.row, rep('sitting-0001', 120), 240));
    expect(again.added).toBe(0); expect(older.added).toBe(0);
    expect(again.row.totalSeconds).toBe(240); expect(older.row.totalSeconds).toBe(240);
  });
  it('a later report for the same sitting adds only the difference', () => {
    const a = ok(applyReport(null, rep('sitting-0001', 120), 0));
    const b = ok(applyReport(a.row, rep('sitting-0001', 300), 120));
    expect(b.added).toBe(180); expect(b.row.totalSeconds).toBe(300);
  });
  it('keeps sittings separate', () => {
    const a = ok(applyReport(null, rep('sitting-0001', 300), 0));
    const b = ok(applyReport(a.row, rep('sitting-0002', 200), 300));
    expect(b.row.sittings).toEqual({ 'sitting-0001': 300, 'sitting-0002': 200 });
    expect(b.row.totalSeconds).toBe(500);
  });
  it('rejects malformed reports', () => {
    for (const bad of [rep('x', 100), rep('has space in it', 100), rep(5, 100), rep('sitting-0001', 0), rep('sitting-0001', -4), rep('sitting-0001', 'abc'), rep('sitting-0001', NaN), rep('sitting-0001', Infinity), rep(undefined, 10), rep('a'.repeat(41), 10)]) {
      const r = applyReport(null, bad, 0);
      expect(r).toEqual({ ok: false, reason: 'bad-report' });
    }
  });
  it('floors fractions and caps one sitting at 12 hours', () => {
    expect(ok(applyReport(null, rep('sitting-0001', 90.9), 0)).added).toBe(90);
    expect(ok(applyReport(null, rep('sitting-0001', 999999), 0)).added).toBe(MAX_SITTING_SECONDS);
  });
  it('limits one person to 16 hours a day across stories', () => {
    const half = ok(applyReport(null, rep('sitting-0001', MAX_SITTING_SECONDS), MAX_DAY_SECONDS - 100));
    expect(half.added).toBe(100);                                        // only 100 s of room left
    expect(applyReport(null, rep('sitting-0002', 50), MAX_DAY_SECONDS)).toEqual({ ok: false, reason: 'day-full' });
  });
  it('allows at most 20 sittings per story per month, but still updates known ones', () => {
    let row = emptyRow();
    for (let i = 0; i < MAX_SITTINGS_PER_STORY_MONTH; i++) row = ok(applyReport(row, rep(`sitting-${String(i).padStart(4, '0')}`, 10), 0)).row;
    expect(applyReport(row, rep('sitting-9999', 10), 0)).toEqual({ ok: false, reason: 'too-many-sittings' });
    expect(ok(applyReport(row, rep('sitting-0000', 60), 0)).row.sittings['sitting-0000']).toBe(60);
  });
  it('refuses names that are unsafe as object keys', () => {
    for (const id of ['__proto__', 'constructor', 'prototype']) expect(applyReport(null, rep(id, 10), 0)).toEqual({ ok: false, reason: 'bad-report' });
    expect(ok(applyReport(null, rep('__proto__x', 10), 0)).row.sittings).toEqual({ '__proto__x': 10 });
  });
});

describe('qualifying', () => {
  it('is 5 minutes, or 20% of a short story', () => {
    expect(qualifyingSeconds(3600)).toBe(300);       // 20% = 720, so 5 minutes comes first
    expect(qualifyingSeconds(1200)).toBe(240);       // 20% = 240 comes first
    expect(qualifyingSeconds(60)).toBe(12);
    expect(qualifyingSeconds(null)).toBe(300);
    expect(qualifyingSeconds(0)).toBe(300);
  });
  it('counts sittings that reach it, never more than 3', () => {
    const row = { sittings: { a: 400, b: 300, c: 299, d: 1000, e: 301 }, totalSeconds: 2300 };
    expect(qualifiedSittings(row, 3600)).toBe(3);     // four reach 300; capped at 3
    expect(qualifiedSittings({ sittings: { a: 299 }, totalSeconds: 299 }, 3600)).toBe(0);
    expect(qualifiedSittings(null, 3600)).toBe(0);
  });
  it('a short story needs only 20%', () => {
    expect(qualifiedSittings({ sittings: { a: 245 }, totalSeconds: 245 }, 1200)).toBe(1);
  });
});

describe('keys', () => {
  it('uses UTC month and day', () => {
    const t = Date.UTC(2026, 11, 31, 23, 59, 59);
    expect(monthOf(t)).toBe('2026-12'); expect(dayOf(t)).toBe('2026-12-31');
    expect(monthOf(t + 2000)).toBe('2027-01');
    expect(monthRowId('u1', 's1', '2026-12')).toBe('u1#s1#2026-12');
    expect(dayRowId('u1', '2026-12-12')).toBe('u1#2026-12-12');
  });
});

describe('monthExpiry', () => {
  it('is the start of the month 14 months later, in epoch seconds', () => {
    expect(monthExpiry('2026-12')).toBe(Date.UTC(2028, 1, 1) / 1000);
    expect(monthExpiry('2026-01')).toBe(Date.UTC(2027, 2, 1) / 1000);
  });
  it('refuses a bad month', () => { expect(() => monthExpiry('nope')).toThrow(); });
});
