// Pure rule for src/lib/matureContent.ts (kept separate so it can be unit tested without Expo).
// Production is OFF, development and staging are ON, unless override is 'true' or 'false' (case and spaces ignored).
export function resolveMatureContent(appEnv: unknown, override: unknown): boolean {
    const o = String(override ?? '').trim().toLowerCase();
    if (o === 'true')  return true;
    if (o === 'false') return false;
    return appEnv !== 'production';
}
