import { liveYearOf, yearOf, MAX_YEAR } from '../../amplify/functions/tag-index-sync/years';

describe('yearOf', () => {
  it('accepts whole years', () => {
    expect(yearOf(1843)).toBe(1843);
    expect(yearOf(2026)).toBe(2026);
    expect(yearOf(MAX_YEAR)).toBe(MAX_YEAR);
  });
  it('accepts a numeric string (raw DynamoDB value)', () => {
    expect(yearOf('1843')).toBe(1843);
  });
  it('is undefined for missing or invalid values', () => {
    expect(yearOf(undefined)).toBeUndefined();
    expect(yearOf(null)).toBeUndefined();
    expect(yearOf('')).toBeUndefined();
    expect(yearOf(0)).toBeUndefined();
    expect(yearOf(-1843)).toBeUndefined();
    expect(yearOf(1843.5)).toBeUndefined();
    expect(yearOf(10000)).toBeUndefined();
    expect(yearOf('abc')).toBeUndefined();
    expect(yearOf(NaN)).toBeUndefined();
    expect(yearOf(true)).toBeUndefined();
  });
});

describe('liveYearOf', () => {
  it('is the year while live', () => {
    expect(liveYearOf(true, 1843, false)).toBe('1843');
  });
  it('marks erotic stories so they stay in their own list', () => {
    expect(liveYearOf(true, 1843, true)).toBe('1843E');
  });
  it('is undefined for drafts (sparse index)', () => {
    expect(liveYearOf(false, 1843, false)).toBeUndefined();
    expect(liveYearOf(false, 1843, true)).toBeUndefined();
  });
  it('is undefined when there is no usable year', () => {
    expect(liveYearOf(true, undefined, false)).toBeUndefined();
    expect(liveYearOf(true, 0, false)).toBeUndefined();
    expect(liveYearOf(true, 'x', false)).toBeUndefined();
  });
});
