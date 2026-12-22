// Which file to delete when an account is deleted: the profile photo the user uploaded.
// Only files under profile-pictures/ are ever removed. A photo copied from Google or Apple sign-in is a web
// address (not a file of ours), and anything else is ignored, so a bad value can never delete another file.
export function profilePhotoKey(uri: unknown): string | null {
  if (typeof uri !== 'string') return null;
  if (!uri.startsWith('profile-pictures/')) return null;
  if (uri.length > 300 || uri.includes('..') || uri.includes('\\') || /[\u0000-\u001f]/.test(uri)) return null;
  const parts = uri.split('/');
  if (parts.length < 3 || parts.some(p => p === '')) return null;
  return uri;
}
