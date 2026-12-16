import { randomUUID } from 'crypto';
import {
  canStartNew, cleanFields, creatorCanDiscard, creatorCanEdit, creatorCanWithdraw, estimateMinutes, eventKind, fileTooBig, isId, isOwnKey, keyKind, keysToDelete,
  keyVersion, nextVersion, OPEN_STATUSES, planFile, planTransition, portalStatus, PORTAL_LABEL, submitProblems, utf8Bytes, wordCount, TEXT_MAX_BYTES,
  type Action, type FileKind, type SubmissionFields,
} from './core';
import { createSubmission, deleteDraft, getSubmission, listEvents, listSubmissions, liveStories, payeeIdOfLogin, readPayee, updateSubmission, type SubmissionRow } from './store';
import { requireMfa } from '../shared/mfa';
import { deleteFiles, fileSize, readText, signedUpload } from './files';

// A creator's own submissions (specs section 93). Who they are comes from the verified sign-in, never from the request.
// action: list | get | save | uploadUrl | submit | withdraw | discard. Returns a JSON string.
const TRIES = 2;
const iso = () => new Date().toISOString();

function view(r: SubmissionRow, live: boolean) {
  const status = portalStatus(r.status, live);
  return {
    id: r.id, status, statusLabel: PORTAL_LABEL[status], title: r.title ?? '', summary: r.summary ?? '', format: r.format ?? null, pov: r.pov ?? null,
    genre: r.genre ?? null, secondaryGenre: r.secondaryGenre ?? null, mood: r.mood ?? null, tone: r.tone ?? null, setting: r.setting ?? null, tags: r.tags ?? [], universe: r.universe ?? null, contentWarnings: r.contentWarnings ?? [], isErotic: r.isErotic === true,
    aiDisclosure: r.aiDisclosure ?? null, rightsConfirmed: r.rightsConfirmed === true, termsVersion: r.termsVersion ?? null, authorNote: r.authorNote ?? null,
    version: r.version ?? 0, words: r.words ?? 0, minutes: estimateMinutes(r.words ?? 0), hasText: !!r.textKey, originalKind: r.originalKind ?? null, hasCover: !!r.coverKey,
    createdIso: r.createdIso, submittedAt: r.submittedAt ?? null,
    canEdit: creatorCanEdit(r.status), canWithdraw: creatorCanWithdraw(r.status), canDiscard: creatorCanDiscard(r.status),
  };
}

async function own(id: unknown, payeeId: string): Promise<SubmissionRow> {
  if (!isId(id)) throw new Error('Not a valid submission.');
  const r = await getSubmission(id);
  if (!r || r.payeeId !== payeeId) throw new Error('That submission was not found.');       // the same message for "not yours" and "not there"
  return r;
}

export const handler = async (event: any): Promise<string> => {
  const groups: string[] = event.identity?.groups ?? [];
  const sub: string | undefined = event.identity?.sub;
  if (!sub || !groups.includes('creator')) throw new Error('Creators only.');
  await requireMfa(sub);
  const payeeId = await payeeIdOfLogin(sub);
  const payee = payeeId ? await readPayee(payeeId) : null;
  if (!payeeId || !payee) throw new Error('This login is not linked to a payee yet. Contact Runts.');
  const a = event.arguments ?? {};
  const now = iso();

  if (a.action === 'list') {
    const rows = await listSubmissions(payeeId);
    const live = await liveStories(rows.filter(r => r.status === 'IN_PRODUCTION' && r.storyId).map(r => r.storyId!));
    return JSON.stringify({
      submissions: rows.map(r => view(r, !!r.storyId && live.has(r.storyId))),
      openCount: rows.filter(r => OPEN_STATUSES.includes(r.status)).length,
      canStartNew: canStartNew(rows.filter(r => OPEN_STATUSES.includes(r.status)).length),
      agreementSigned: !!payee.agreementSignedAt,
    });
  }

  if (a.action === 'get') {
    const r = await own(a.id, payeeId);
    const [events, live, text] = await Promise.all([
      listEvents(r.id),
      r.status === 'IN_PRODUCTION' && r.storyId ? liveStories([r.storyId]) : Promise.resolve(new Set<string>()),
      r.textKey ? readText(r.textKey) : Promise.resolve(''),
    ]);
    return JSON.stringify({
      ...view(r, !!r.storyId && live.has(r.storyId)), text,
      events: events.sort((x, y) => (x.at < y.at ? -1 : 1)).map(e => ({ at: e.at, kind: e.kind, actor: e.actor, note: e.note ?? null, version: e.version ?? null })),
    });
  }

  if (a.action === 'save') {
    const input = typeof a.input === 'string' && a.input.length <= 20000 ? safeJson(a.input) : null;
    if (!input) throw new Error('Could not read that.');
    const cleaned = cleanFields(input.fields);
    if (!cleaned.ok) throw new Error(cleaned.errors[0]);
    const f = cleaned.value;

    let row: SubmissionRow;
    if (a.id == null || a.id === '') {
      const open = (await listSubmissions(payeeId)).filter(r => OPEN_STATUSES.includes(r.status)).length;
      if (!canStartNew(open)) throw new Error('You have too many open submissions. Finish or withdraw one first.');
      row = { id: randomUUID(), payeeId, status: 'DRAFT', createdIso: now, version: 0 };
      if (!(await createSubmission(row, now))) throw new Error('Could not start the draft; try again.');
    } else {
      row = await own(a.id, payeeId);
      if (!creatorCanEdit(row.status)) throw new Error('This submission can no longer be edited. Contact Runts if something needs to change.');
    }

    const patch: Record<string, unknown> = {
      title: f.title || null, summary: f.summary || null, format: f.format, pov: f.pov, genre: f.genre, secondaryGenre: f.secondaryGenre, mood: f.mood, tone: f.tone, setting: f.setting, tags: f.tags.length ? f.tags : null,
      universe: f.universe, contentWarnings: f.contentWarnings.length ? f.contentWarnings : null, isErotic: f.isErotic, aiDisclosure: f.aiDisclosure,
      rightsConfirmed: f.rightsConfirmed, rightsConfirmedAt: f.rightsConfirmed ? (row.rightsConfirmed ? row.rightsConfirmedAt ?? now : now) : null,
      termsVersion: f.termsVersion, authorNote: f.authorNote,
    };
    const next = nextVersion(row.version);

    if (input.textKey != null) {
      const key = input.textKey;
      if (!isOwnKey(payeeId, row.id, key) || keyKind(key) !== 'text' || keyVersion(key) !== next) throw new Error('That upload does not belong to this submission.');
      const size = await fileSize(key);
      if (size == null) throw new Error('The story was not uploaded. Try again.');
      if (fileTooBig('text', size)) { await deleteFiles([key]); throw new Error('The story is too long (most 1 MB of text).'); }
      const text = await readText(key);
      if (utf8Bytes(text) > TEXT_MAX_BYTES) { await deleteFiles([key]); throw new Error('The story is too long (most 1 MB of text).'); }
      patch.textKey = key; patch.words = wordCount(text); patch.version = next;
    }
    if (input.originalKey != null) {
      const key = input.originalKey;
      const kind = typeof key === 'string' ? keyKind(key) : null;
      const v = typeof key === 'string' ? keyVersion(key) : null;
      if (!isOwnKey(payeeId, row.id, key) || (kind !== 'docx' && kind !== 'text') || v == null || v > Math.max(next, row.version ?? 0)) throw new Error('That upload does not belong to this submission.');
      const size = await fileSize(key);
      if (size == null) throw new Error('The file was not uploaded. Try again.');
      if (fileTooBig(kind as FileKind, size)) { await deleteFiles([key]); throw new Error('That file is too large.'); }
      patch.originalKey = key; patch.originalKind = kind;
    }
    if (input.coverKey != null) {
      const key = input.coverKey;
      if (!isOwnKey(payeeId, row.id, key) || keyKind(key) !== 'cover') throw new Error('That upload does not belong to this submission.');
      const size = await fileSize(key);
      if (size == null) throw new Error('The cover was not uploaded. Try again.');
      if (fileTooBig('cover', size)) { await deleteFiles([key]); throw new Error('The cover is too large.'); }
      patch.coverKey = key;
    }

    if (!(await updateSubmission(row.id, { status: row.status, version: row.version ?? 0 }, patch, now))) throw new Error('This submission changed while saving; reload and try again.');
    const saved = await getSubmission(row.id);
    return JSON.stringify(view(saved!, false));
  }

  if (a.action === 'uploadUrl') {
    const r = await own(a.id, payeeId);
    if (!creatorCanEdit(r.status)) throw new Error('This submission can no longer be edited.');
    const plan = planFile({ payeeId, submissionId: r.id, kind: a.kind, contentType: a.contentType, version: nextVersion(r.version) });
    if (!plan.ok) throw new Error(plan.error);
    return JSON.stringify({ key: plan.key, url: await signedUpload(plan.key, plan.contentType), maxBytes: plan.maxBytes });
  }

  if (a.action === 'submit' || a.action === 'withdraw') {
    const action = a.action as Action;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const r = await own(a.id, payeeId);
      const plan = planTransition('creator', action, r.status, a.note);
      if (!plan.ok) throw new Error(plan.error);
      const patch: Record<string, unknown> = { status: plan.to };
      if (action === 'submit') {
        const fields = cleanFields({ ...r, tags: r.tags, contentWarnings: r.contentWarnings });
        const problems = submitProblems(
          (fields.ok ? fields.value : ({} as SubmissionFields)),
          { agreementSignedAt: payee.agreementSignedAt, hasText: !!r.textKey, words: r.words ?? 0, openCount: 0 },
        );
        if (problems.length) throw new Error(problems[0]);
        patch.submittedAt = r.submittedAt ?? now;
      }
      const ok = await updateSubmission(r.id, { status: r.status, version: r.version ?? 0 }, patch, now, {
        eventId: randomUUID(), at: now, actor: 'creator', kind: eventKind(action, r.status), fromStatus: plan.from, toStatus: plan.to, ...(plan.note ? { note: plan.note } : {}), version: r.version ?? 0,
      });
      if (ok) return JSON.stringify(view((await getSubmission(r.id))!, false));
    }
    throw new Error('This submission changed while saving; reload and try again.');
  }

  if (a.action === 'discard') {
    const r = await own(a.id, payeeId);
    if (!creatorCanDiscard(r.status)) throw new Error('Only a draft can be deleted. You can withdraw a submission instead.');
    if (!(await deleteDraft(r.id, payeeId))) throw new Error('This submission changed; reload and try again.');
    await deleteFiles(keysToDelete(payeeId, r.id, r));
    return JSON.stringify({ id: r.id, deleted: true });
  }

  throw new Error('Unknown action.');
};

function safeJson(s: string): any | null {
  try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
