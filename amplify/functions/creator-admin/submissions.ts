import { randomUUID } from 'crypto';
import {
  cleanFields, eventKind, isId, planTransition, storyPrefill, type Action, type Status, type SubmissionFields,
} from '../creator-submissions/core';
import { getSubmission, listEvents, updateSubmission, type SubmissionRow } from '../creator-submissions/store';
import { readText, signedDownload } from '../creator-submissions/files';
import { payeeRow, readStoryPayee, writeStoryPayee } from './store';

// Admin side of creator submissions (specs section 93): read one with its text and files, move it through review, and link it to the Story
// the CMS made from it. The CMS reads the Submission and SubmissionEvent rows for the inbox directly (admin read); everything that writes is here.
const ADMIN_ACTIONS: readonly Action[] = ['startReview', 'requestChanges', 'decline', 'accept'];
const TRIES = 3;

async function load(id: unknown): Promise<SubmissionRow> {
  if (!isId(id)) throw new Error('Not a valid submission.');
  const r = await getSubmission(id);
  if (!r) throw new Error('That submission does not exist.');
  return r;
}

// action 'submissionRead': the row's fields, the text, the history, short-lived links to the original file and cover, and the Story form prefill.
export async function submissionRead(a: any): Promise<string> {
  const r = await load(a.submissionId);
  const [text, events, originalUrl, coverUrl, payee] = await Promise.all([
    r.textKey ? readText(r.textKey) : Promise.resolve(''),
    listEvents(r.id),
    r.originalKey ? signedDownload(r.originalKey) : Promise.resolve(null),
    r.coverKey ? signedDownload(r.coverKey) : Promise.resolve(null),
    payeeRow(r.payeeId),
  ]);
  const cleaned = cleanFields(r);
  const prefill = cleaned.ok ? storyPrefill(cleaned.value as SubmissionFields, text, { payeeId: r.payeeId, submissionId: r.id }) : null;
  return JSON.stringify({
    id: r.id, status: r.status, payeeId: r.payeeId, payeeName: payee?.name ?? '', payeeEmail: payee?.email ?? null, storyId: r.storyId ?? null,
    authorNote: r.authorNote ?? null, words: r.words ?? 0, version: r.version ?? 0, originalKind: r.originalKind ?? null, originalUrl, coverUrl, text, prefill,
    events: events.sort((x, y) => (x.at < y.at ? -1 : 1)),
  });
}

// action 'submissionAct', op startReview | requestChanges | decline | accept. A note is required for requestChanges and decline.
export async function submissionAct(a: any, nowIso: string): Promise<string> {
  const op = a.op as Action;
  if (!ADMIN_ACTIONS.includes(op)) throw new Error('Unknown review action.');
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const r = await load(a.submissionId);
    const plan = planTransition('admin', op, r.status, a.note);
    if (!plan.ok) throw new Error(plan.error);
    const ok = await updateSubmission(r.id, { status: r.status, version: r.version ?? 0 }, { status: plan.to }, nowIso, {
      eventId: randomUUID(), at: nowIso, actor: 'admin', kind: eventKind(op, r.status), fromStatus: plan.from, toStatus: plan.to, ...(plan.note ? { note: plan.note } : {}), version: r.version ?? 0,
    });
    if (ok) return JSON.stringify({ id: r.id, status: plan.to as Status });
  }
  throw new Error('The submission changed while saving; try again.');
}

// action 'submissionLink': the CMS made a Story from an accepted submission. Record it, move to In production, and make the author the story's payee.
export async function submissionLink(a: any, nowIso: string): Promise<string> {
  if (!isId(a.storyId)) throw new Error('Not a valid story.');
  const story = await readStoryPayee(a.storyId);
  if (!story.exists) throw new Error('That story does not exist.');
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const r = await load(a.submissionId);
    if (r.storyId && r.storyId !== a.storyId) throw new Error('This submission is already linked to a different story.');
    const plan = planTransition('admin', 'markInProduction', r.status, null);
    if (!plan.ok) throw new Error(plan.error);
    if (story.payeeId && story.payeeId !== r.payeeId) throw new Error('That story already has a different payee.');
    const ok = await updateSubmission(r.id, { status: r.status, version: r.version ?? 0 }, { status: plan.to, storyId: a.storyId }, nowIso, {
      eventId: randomUUID(), at: nowIso, actor: 'admin', kind: eventKind('markInProduction', r.status), fromStatus: plan.from, toStatus: plan.to, version: r.version ?? 0,
    });
    if (!ok) continue;
    // The pay link. Same write the CMS uses for any story: payee plus who did the audio (Runts, since the submission is text only).
    for (let t = 0; t < TRIES; t++) {
      const cur = await readStoryPayee(a.storyId);
      if (cur.payeeId === r.payeeId) break;
      if (await writeStoryPayee({ storyId: a.storyId, oldPayeeId: cur.payeeId, payeeId: r.payeeId, audioBy: 'RUNTS', nowIso })) break;
    }
    return JSON.stringify({ id: r.id, status: plan.to, storyId: a.storyId });
  }
  throw new Error('The submission changed while saving; try again.');
}
