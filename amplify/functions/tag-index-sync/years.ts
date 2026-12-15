// The "live stories of a year" index key. Story.liveYear = "<year>" while the story is live and has a published
// year ("<year>E" for an erotic story, so erotic stories never mix into the regular list); otherwise undefined,
// and the attribute is removed (sparse index: drafts and stories without a year are simply not in it).
// `byLiveYearAndPublishedAt` then answers "live stories published in 1843, newest first" as one exact indexed
// query at any catalog size.
export const MIN_YEAR = 1;
export const MAX_YEAR = 9999;

// The year as a whole number in range, or undefined (missing, blank, fractional, zero, negative, not a number).
export function yearOf(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return undefined;
  const y = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(y) && y >= MIN_YEAR && y <= MAX_YEAR ? y : undefined;
}

export function liveYearOf(live: boolean, publishedYear: unknown, erotic: boolean): string | undefined {
  const y = yearOf(publishedYear);
  return live && y !== undefined ? `${y}${erotic ? 'E' : ''}` : undefined;
}
