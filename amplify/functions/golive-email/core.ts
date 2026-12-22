// Go-live email to creators: pure rules (no AWS here, so they can be tested). See specs section 102k.

export const FROM_ADDRESS = 'Runts <noreply@runts.app>';
export const PORTAL_URL = 'https://creators.runts.app';

/** The parts of a Story stream image this function reads (already unmarshalled). */
export type StoryImage = { id?: string; title?: string; live?: string; poolPayeeId?: string; goLiveEmailAt?: string };

/** True when this stream record is the moment a story went live: created live, or live changed from anything else to 'true'. */
export function wentLive(eventName: string | undefined, oldImage?: StoryImage | null, newImage?: StoryImage | null): boolean {
  if (eventName !== 'INSERT' && eventName !== 'MODIFY') return false;
  if (!newImage || newImage.live !== 'true') return false;
  if (oldImage && oldImage.live === 'true') return false;
  return true;
}

export function isValidEmail(s: unknown): s is string {
  return typeof s === 'string' && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s.trim()) && s.length <= 254;
}

/** The address to write to: the contact email on the payee, else the portal login email; null when neither is usable. */
export function pickRecipient(payee?: { email?: string | null; loginEmail?: string | null } | null): string | null {
  if (!payee) return null;
  for (const c of [payee.email, payee.loginEmail]) if (isValidEmail(c)) return c.trim();
  return null;
}

export function storyUrl(storyId: string): string {
  return `https://runts.app/story/${encodeURIComponent(storyId)}`;
}

const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Subject, plain text and HTML. No money or earnings wording on purpose: the email only says the story is live and where to look. */
export function buildEmail(args: { title?: string; payeeName?: string; storyId: string }): { subject: string; text: string; html: string } {
  const title = oneLine(args.title || 'Your story') || 'Your story';
  const name = oneLine(args.payeeName || '');
  const url = storyUrl(args.storyId);
  const hello = name ? `Hello ${name},` : 'Hello,';
  const subject = oneLine(`"${title}" is now live on Runts`).slice(0, 200);
  const text = [
    hello,
    '',
    `Your story "${title}" is now live on Runts. Listeners can find it here:`,
    url,
    '',
    'You can see how it is doing, and your monthly statements, in the creators portal:',
    PORTAL_URL,
    '',
    'Thank you for writing for Runts.',
    'The Runts team',
  ].join('\n');
  const html =
    `<p>${esc(hello)}</p>` +
    `<p>Your story <strong>&ldquo;${esc(title)}&rdquo;</strong> is now live on Runts. Listeners can find it here:<br>` +
    `<a href="${esc(url)}">${esc(url)}</a></p>` +
    `<p>You can see how it is doing, and your monthly statements, in the creators portal:<br>` +
    `<a href="${PORTAL_URL}">${PORTAL_URL}</a></p>` +
    `<p>Thank you for writing for Runts.<br>The Runts team</p>`;
  return { subject, text, html };
}

/** 'send' only when switched on (production); anywhere else the function only logs what it would have sent. */
export function modeFrom(env: Record<string, string | undefined>): 'send' | 'log' {
  return env.GOLIVE_EMAIL_MODE === 'send' ? 'send' : 'log';
}

/** Test aid: when set, every email goes to this one address instead, with the real recipient in the subject. */
export function redirectFrom(env: Record<string, string | undefined>): string | null {
  const r = env.GOLIVE_EMAIL_REDIRECT_TO;
  return isValidEmail(r) ? r.trim() : null;
}
