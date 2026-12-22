import { requireAdminMfa } from '../shared/mfa';
import { planInvite, planStoryPayeeInput, cleanEmail, isId } from './core';
import {
  addToCreatorGroup, createLogin, emailBelongsToOtherPayee, loginOfPayee, payeeRow, readStoryPayee, saveLink, usersByEmail, writeStoryPayee,
} from './store';
import { submissionAct, submissionLink, submissionRead } from './submissions';
import { documentList, documentSave, documentUploadUrl } from './documents';

// Admin-only. action 'invite': give a payee a portal login. action 'setStoryPayee': say who is paid for a story.
// Neither moves money. Returns a JSON string the CMS shows. See core.ts and specs section 88.
const TRIES = 3;

export const handler = async (event: any): Promise<string> => {
  const groups: string[] = event.identity?.groups ?? [];
  if (!groups.includes('admin')) throw new Error('Admins only.');
  await requireAdminMfa(event.identity?.sub);
  const a = event.arguments ?? {};
  const nowIso = new Date().toISOString();

  if (a.action === 'setStoryPayee') {
    const plan = planStoryPayeeInput({ storyId: a.storyId, payeeId: a.payeeId, audioBy: a.audioBy });
    if (!plan.ok) throw new Error(plan.error);
    if (plan.payeeId && !(await payeeRow(plan.payeeId))) throw new Error('That payee does not exist.');
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const cur = await readStoryPayee(plan.storyId);
      if (!cur.exists) throw new Error('That story does not exist.');
      if (await writeStoryPayee({ storyId: plan.storyId, oldPayeeId: cur.payeeId, payeeId: plan.payeeId, audioBy: plan.audioBy, nowIso })) {
        return JSON.stringify({ storyId: plan.storyId, payeeId: plan.payeeId, audioBy: plan.audioBy });
      }
    }
    throw new Error('The story changed while saving; try again.');
  }

  if (a.action === 'invite') {
    if (!isId(a.payeeId)) throw new Error('Not a valid payee.');
    const email = cleanEmail(a.email);
    const payee = await payeeRow(a.payeeId);
    const [existing, otherPayee, users] = await Promise.all([
      loginOfPayee(a.payeeId),
      email ? emailBelongsToOtherPayee(email, a.payeeId) : Promise.resolve(false),
      email ? usersByEmail(email) : Promise.resolve([]),
    ]);
    const plan = planInvite(a.email, { payeeExists: !!payee, payeeLinkedTo: existing, emailLinkedToOtherPayee: otherPayee, users });
    if (!plan.ok) throw new Error(plan.error);
    if (plan.action === 'create') {
      const sub = await createLogin(email!, false);
      await addToCreatorGroup(email!);
      await saveLink({ sub, payeeId: a.payeeId, email: email!, nowIso });
      return JSON.stringify({ payeeId: a.payeeId, email, result: 'invited' });
    }
    if (plan.action === 'link') {
      await addToCreatorGroup(plan.username);
      await saveLink({ sub: plan.sub, payeeId: a.payeeId, email: email!, nowIso });
      return JSON.stringify({ payeeId: a.payeeId, email, result: 'linked-existing-account' });
    }
    await createLogin(email!, true);            // resend the invitation to a login that has not been used yet
    return JSON.stringify({ payeeId: a.payeeId, email, result: 'resent' });
  }

  if (a.action === 'submissionRead') return submissionRead(a);
  if (a.action === 'submissionAct') return submissionAct(a, nowIso);
  if (a.action === 'submissionLink') return submissionLink(a, nowIso);

  if (a.action === 'documentUploadUrl') return documentUploadUrl(a, nowIso);
  if (a.action === 'documentSave') return documentSave(a, nowIso, event.identity?.sub);
  if (a.action === 'documentList') return documentList(a);

  throw new Error('Unknown action.');
};
