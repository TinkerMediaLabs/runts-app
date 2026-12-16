// Story submissions from creators (specs section 93). Pure rules, no storage, so they can be tested.
// A submission is a private draft that seeds a Story in the CMS. It is never a Story itself.

// ── Statuses ──
// LIVE is not stored: the portal shows it when the linked Story is live (see portalStatus).
export const STATUSES = ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'CHANGES_REQUESTED', 'ACCEPTED', 'IN_PRODUCTION', 'DECLINED', 'WITHDRAWN'] as const;
export type Status = (typeof STATUSES)[number];
export const isStatus = (v: unknown): v is Status => typeof v === 'string' && (STATUSES as readonly string[]).includes(v);

// Open = still being worked on by the author or by Runts. Counts toward the per-creator cap.
export const OPEN_STATUSES: readonly Status[] = ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'CHANGES_REQUESTED'];
export const MAX_OPEN_PER_CREATOR = 5;
export const canStartNew = (openCount: number) => openCount < MAX_OPEN_PER_CREATOR;

// Owner decision (Dec 15): no edits once submitted. The author can edit only a draft, or a submission Runts sent back.
// After that, corrections go through a support ticket to Runts.
export const creatorCanEdit = (s: Status) => s === 'DRAFT' || s === 'CHANGES_REQUESTED';
export const creatorCanWithdraw = (s: Status) => s === 'SUBMITTED' || s === 'IN_REVIEW' || s === 'CHANGES_REQUESTED';
export const creatorCanDiscard = (s: Status) => s === 'DRAFT';       // a draft that was never submitted can simply be deleted

export type Action = 'submit' | 'withdraw' | 'startReview' | 'requestChanges' | 'decline' | 'accept' | 'markInProduction';
export type Actor = 'creator' | 'admin';
const ACTOR: Record<Action, Actor> = { submit: 'creator', withdraw: 'creator', startReview: 'admin', requestChanges: 'admin', decline: 'admin', accept: 'admin', markInProduction: 'admin' };
const NEEDS_NOTE: readonly Action[] = ['requestChanges', 'decline'];                    // the author is always told why
const MOVES: Record<Action, { from: readonly Status[]; to: Status }> = {
  submit: { from: ['DRAFT', 'CHANGES_REQUESTED'], to: 'SUBMITTED' },
  withdraw: { from: ['SUBMITTED', 'IN_REVIEW', 'CHANGES_REQUESTED'], to: 'WITHDRAWN' },
  startReview: { from: ['SUBMITTED'], to: 'IN_REVIEW' },
  requestChanges: { from: ['IN_REVIEW'], to: 'CHANGES_REQUESTED' },
  decline: { from: ['SUBMITTED', 'IN_REVIEW'], to: 'DECLINED' },
  accept: { from: ['SUBMITTED', 'IN_REVIEW'], to: 'ACCEPTED' },
  markInProduction: { from: ['ACCEPTED'], to: 'IN_PRODUCTION' },
};
export const NOTE_MAX = 2000;

export type TransitionPlan = { ok: false; error: string } | { ok: true; from: Status; to: Status; note: string | null };

export function planTransition(actor: Actor, action: unknown, from: unknown, noteRaw?: unknown): TransitionPlan {
  if (typeof action !== 'string' || !(action in MOVES)) return { ok: false, error: 'Unknown action.' };
  const act = action as Action;
  if (ACTOR[act] !== actor) return { ok: false, error: 'You cannot do that.' };
  if (!isStatus(from)) return { ok: false, error: 'Unknown status.' };
  if (!MOVES[act].from.includes(from)) return { ok: false, error: `That cannot be done while the submission is ${from.toLowerCase().replace(/_/g, ' ')}.` };
  const note = typeof noteRaw === 'string' ? noteRaw.trim() : '';
  if (note.length > NOTE_MAX) return { ok: false, error: `The note is too long (most ${NOTE_MAX} characters).` };
  if (NEEDS_NOTE.includes(act) && !note) return { ok: false, error: 'Add a note for the author.' };
  return { ok: true, from, to: MOVES[act].to, note: note || null };
}

// What the author sees. LIVE comes from the linked Story, never from the submission row.
export type PortalStatus = Status | 'LIVE';
export const portalStatus = (s: Status, storyLive: boolean): PortalStatus => (s === 'IN_PRODUCTION' && storyLive ? 'LIVE' : s);
export const PORTAL_LABEL: Record<PortalStatus, string> = {
  DRAFT: 'Draft', SUBMITTED: 'Submitted', IN_REVIEW: 'In review', CHANGES_REQUESTED: 'Changes requested', ACCEPTED: 'Accepted',
  IN_PRODUCTION: 'In production', LIVE: 'Live', DECLINED: 'Declined', WITHDRAWN: 'Withdrawn',
};

// ── Fields ──
export const FORMATS = ['SHORT_STORY', 'NOVELLA', 'FLASH_FICTION'] as const;
export const POVS = ['THIRD_PERSON', 'SECOND_PERSON', 'FIRST_PERSON', 'MULTIPLE_POV'] as const;
export const AI_DISCLOSURES = ['HUMAN', 'AI_ASSISTED', 'AI_GENERATED'] as const;       // how the TEXT was written (narration is Runts' side)
export const LIMITS = { title: 120, summary: 600, genre: 60, secondary: 60, mood: 60, tone: 60, setting: 60, universe: 80, tag: 40, tags: 8, warning: 40, warnings: 10, authorNote: 1000, termsVersion: 20 };

export type SubmissionFields = {
  title: string; summary: string; format: (typeof FORMATS)[number] | null; pov: (typeof POVS)[number] | null;
  // The author's tagging ideas, as plain text. Runts alone chooses the real tags; these only help the editor (shown on the story form).
  genre: string | null; secondaryGenre: string | null; mood: string | null; tone: string | null; setting: string | null;
  tags: string[]; universe: string | null; contentWarnings: string[];
  isErotic: boolean; aiDisclosure: (typeof AI_DISCLOSURES)[number] | null;
  rightsConfirmed: boolean; termsVersion: string | null; authorNote: string | null;
};

const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
function list(v: unknown, max: number, itemMax: number, label: string, errors: string[]): string[] {
  if (v == null) return [];
  if (!Array.isArray(v)) { errors.push(`${label} must be a list.`); return []; }
  const out: string[] = [];
  for (const x of v) {
    const s = str(x);
    if (!s) continue;
    if (s.length > itemMax) { errors.push(`Each ${label.toLowerCase()} entry can be at most ${itemMax} characters.`); continue; }
    if (!out.some(o => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  if (out.length > max) { errors.push(`At most ${max} ${label.toLowerCase()} entries.`); return out.slice(0, max); }
  return out;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], label: string, errors: string[]): T | null {
  if (v == null || v === '') return null;
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T;
  errors.push(`${label} is not a valid choice.`);
  return null;
}

// Saving a draft is lenient (a half-finished draft is fine) but never stores junk: types, lengths and choices are checked.
export function cleanFields(input: any): { ok: true; value: SubmissionFields } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const i = input ?? {};
  const title = str(i.title);
  if (title.length > LIMITS.title) errors.push(`The title can be at most ${LIMITS.title} characters.`);
  const summary = typeof i.summary === 'string' ? i.summary.trim() : '';
  if (summary.length > LIMITS.summary) errors.push(`The summary can be at most ${LIMITS.summary} characters.`);
  const genre = str(i.genre) || null;
  if (genre && genre.length > LIMITS.genre) errors.push(`The genre can be at most ${LIMITS.genre} characters.`);
  const plain = (v: unknown, max: number, label: string) => {
    const t = str(v) || null;
    if (t && t.length > max) errors.push(`${label} can be at most ${max} characters.`);
    return t;
  };
  const secondaryGenre = plain(i.secondaryGenre, LIMITS.secondary, 'The secondary genre');
  const mood = plain(i.mood, LIMITS.mood, 'The mood');
  const tone = plain(i.tone, LIMITS.tone, 'The tone');
  const setting = plain(i.setting, LIMITS.setting, 'The setting');
  const universe = str(i.universe) || null;
  if (universe && universe.length > LIMITS.universe) errors.push(`The universe can be at most ${LIMITS.universe} characters.`);
  const authorNote = typeof i.authorNote === 'string' ? i.authorNote.trim() || null : null;
  if (authorNote && authorNote.length > LIMITS.authorNote) errors.push(`The note can be at most ${LIMITS.authorNote} characters.`);
  const termsVersion = str(i.termsVersion) || null;
  if (termsVersion && termsVersion.length > LIMITS.termsVersion) errors.push('Not a valid terms version.');
  const value: SubmissionFields = {
    title, summary, genre, secondaryGenre, mood, tone, setting, universe, authorNote, termsVersion,
    format: oneOf(i.format, FORMATS, 'Format', errors),
    pov: oneOf(i.pov, POVS, 'Point of view', errors),
    aiDisclosure: oneOf(i.aiDisclosure, AI_DISCLOSURES, 'The AI disclosure', errors),
    tags: list(i.tags, LIMITS.tags, LIMITS.tag, 'Tags', errors),
    contentWarnings: list(i.contentWarnings, LIMITS.warnings, LIMITS.warning, 'Content warnings', errors),
    isErotic: i.isErotic === true,          // owner decision (Dec 15): erotic content is treated like everything else, it only sets the flag the CMS needs
    rightsConfirmed: i.rightsConfirmed === true,
  };
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

// ── Text and files ──
export const MIN_WORDS = 100;                       // below this it is not a story
export const TEXT_MAX_BYTES = 1024 * 1024;          // 1 MB of text is about 170,000 words
export const DOCX_MAX_BYTES = 5 * 1024 * 1024;
export const COVER_MAX_BYTES = 5 * 1024 * 1024;
export const WORDS_PER_MINUTE = 150;                // the same figure the content budget uses

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);
export const estimateMinutes = (words: number) => Math.round(words / WORDS_PER_MINUTE);
export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

export type FileKind = 'text' | 'docx' | 'cover';
const KINDS: Record<FileKind, { types: Record<string, string>; max: number }> = {
  text: { types: { 'text/plain': 'txt' }, max: TEXT_MAX_BYTES },
  docx: { types: { 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' }, max: DOCX_MAX_BYTES },
  cover: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }, max: COVER_MAX_BYTES },
};
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

// Every file of a submission lives under its own prefix, so a creator can only ever ask for links inside it.
export const submissionPrefix = (payeeId: string, submissionId: string) => `submissions/${payeeId}/${submissionId}/`;

export type FilePlan = { ok: false; error: string } | { ok: true; key: string; contentType: string; maxBytes: number };
// text and docx are versioned (v1, v2 ...) so a revision never overwrites what was submitted before; the cover is one file.
export function planFile(a: { payeeId: unknown; submissionId: unknown; kind: unknown; contentType: unknown; version?: unknown }): FilePlan {
  if (!isId(a.payeeId) || !isId(a.submissionId)) return { ok: false, error: 'Not a valid submission.' };
  if (typeof a.kind !== 'string' || !(a.kind in KINDS)) return { ok: false, error: 'Not a valid file kind.' };
  const k = KINDS[a.kind as FileKind];
  const ext = typeof a.contentType === 'string' ? k.types[a.contentType] : undefined;
  if (!ext) return { ok: false, error: 'That file type is not allowed.' };
  const prefix = submissionPrefix(a.payeeId, a.submissionId);
  if (a.kind === 'cover') return { ok: true, key: `${prefix}cover.${ext}`, contentType: a.contentType as string, maxBytes: k.max };
  const v = a.version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 99) return { ok: false, error: 'Not a valid version.' };
  return { ok: true, key: `${prefix}v${v}.${ext}`, contentType: a.contentType as string, maxBytes: k.max };
}

// A key the client sends back (after uploading) is only trusted if it is inside this submission's own prefix.
export const isOwnKey = (payeeId: string, submissionId: string, key: unknown): key is string =>
  typeof key === 'string' && key.startsWith(submissionPrefix(payeeId, submissionId)) && !key.includes('..') && !key.includes('//') && /^[A-Za-z0-9._\/-]+$/.test(key) && key.length <= 200;

export const fileTooBig = (kind: FileKind, bytes: number) => bytes > KINDS[kind].max;

// ── Submit ──
export type SubmitContext = { agreementSignedAt: string | null; hasText: boolean; words: number; openCount: number };
// Everything that must be true before a submission can be sent. Returns the plain-language problems (empty = ready).
export function submitProblems(f: SubmissionFields, ctx: SubmitContext): string[] {
  const p: string[] = [];
  if (!ctx.agreementSignedAt) p.push('Runts needs your signed agreement on file before you can submit. Contact Runts.');
  if (!f.title) p.push('Add a title.');
  if (!f.summary) p.push('Add a short summary.');
  if (!ctx.hasText) p.push('Paste your story or upload a .docx or .txt file.');
  else if (ctx.words < MIN_WORDS) p.push(`The story is too short (at least ${MIN_WORDS} words).`);
  if (!f.aiDisclosure) p.push('Say how the story was written (by you, with AI help, or by AI).');
  if (!f.rightsConfirmed || !f.termsVersion) p.push('Confirm that you own the rights and accept the terms.');
  return p;
}

// ── Promotion to a Story ──
// What the CMS story form is prefilled with when Runts accepts a submission. Nothing here goes live: the form saves an unpublished
// Story, and an admin adds audio, preview, tags and then publishes. licenseType 'licensed' is the owner's decision (Dec 15).
export type StoryPrefill = {
  title: string; summary: string; transcript: string; storyFormat: string; pov: string; isErotic: boolean; contentWarnings: string[];
  licenseType: 'licensed'; live: false; universeName: string | null; suggestedGenre: string | null; suggestedSecondary: string | null; suggestedMood: string | null;
  suggestedTone: string | null; suggestedSetting: string | null; suggestedTags: string[];
  poolPayeeId: string; poolAudioBy: 'RUNTS'; submissionId: string;
};
export function storyPrefill(f: SubmissionFields, text: string, ids: { payeeId: string; submissionId: string }): StoryPrefill {
  return {
    title: f.title, summary: f.summary, transcript: text, storyFormat: f.format ?? '', pov: f.pov ?? '', isErotic: f.isErotic,
    contentWarnings: f.contentWarnings, licenseType: 'licensed', live: false, universeName: f.universe, suggestedGenre: f.genre, suggestedSecondary: f.secondaryGenre, suggestedMood: f.mood,
    suggestedTone: f.tone, suggestedSetting: f.setting, suggestedTags: f.tags,
    poolPayeeId: ids.payeeId, poolAudioBy: 'RUNTS', submissionId: ids.submissionId,
  };
}

// ── History events ──
// One row per status change (SubmissionEvent). The kind is what the author and the CMS read in the timeline.
export const eventKind = (action: Action, from: Status): string => {
  if (action === 'submit') return from === 'CHANGES_REQUESTED' ? 'resubmitted' : 'submitted';
  return ({ withdraw: 'withdrawn', startReview: 'review_started', requestChanges: 'changes_requested', decline: 'declined', accept: 'accepted', markInProduction: 'in_production' } as Record<string, string>)[action];
};

// A saved file's version is in its name (v1.txt, v2.docx). A save may only use the NEXT version, so an earlier one is never overwritten.
export const keyVersion = (key: string): number | null => {
  const m = /\/v(\d{1,2})\.(txt|docx)$/.exec(key);
  return m ? Number(m[1]) : null;
};
export const keyKind = (key: string): FileKind | null => (/\/v\d{1,2}\.txt$/.test(key) ? 'text' : /\/v\d{1,2}\.docx$/.test(key) ? 'docx' : /\/cover\.(jpg|png|webp)$/.test(key) ? 'cover' : null);
export const nextVersion = (current: number | null | undefined) => (typeof current === 'number' && current >= 0 ? current : 0) + 1;

// The files a discarded draft leaves behind in storage: every text version, plus the original upload and the cover if any.
export function keysToDelete(payeeId: string, submissionId: string, row: { version?: number | null; originalKey?: string | null; coverKey?: string | null }): string[] {
  const prefix = submissionPrefix(payeeId, submissionId);
  const keys: string[] = [];
  for (let v = 1; v <= (row.version ?? 0); v++) keys.push(`${prefix}v${v}.txt`);
  if (row.originalKey) keys.push(row.originalKey);
  if (row.coverKey) keys.push(row.coverKey);
  return [...new Set(keys)];
}
