// A story id as the app sends it: letters, digits, dashes and underscores only, so a bad value never becomes a table key.
export function cleanStoryId(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : null;
}
