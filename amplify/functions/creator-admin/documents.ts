import { randomBytes, randomUUID } from 'crypto';
import { fileSize, signedDownload, signedUpload } from '../creator-submissions/files';
import { DOC_MAX_BYTES, planDocumentSave, planDocumentUpload } from './core';
import { documentsOf, payeeRow, putDocument, setAgreementSigned } from './store';

// Signed documents kept for a payee (specs section 102t). Files are private (creator-agreements/{payeeId}/); the CMS gets short-lived links.
// No tax forms and no tax numbers: those are never stored in the app.

// action 'documentUploadUrl': a short-lived link to PUT one PDF to, and the key it will be stored under.
export async function documentUploadUrl(a: any, nowIso: string): Promise<string> {
  const plan = planDocumentUpload(a, nowIso, randomBytes(8).toString('hex'));
  if (!plan.ok) throw new Error(plan.error);
  if (!(await payeeRow(plan.payeeId))) throw new Error('That payee does not exist.');
  return JSON.stringify({ key: plan.key, uploadUrl: await signedUpload(plan.key, 'application/pdf'), contentType: 'application/pdf' });
}

// action 'documentSave': after the upload. Checks the file is there and not too big, records it, and (for a signed license with a date) sets the payee's signature date.
export async function documentSave(a: any, nowIso: string, adminSub: string | undefined): Promise<string> {
  const plan = planDocumentSave(a);
  if (!plan.ok) throw new Error(plan.error);
  if (!(await payeeRow(plan.payeeId))) throw new Error('That payee does not exist.');
  const size = await fileSize(plan.key);
  if (size === null) throw new Error('The file was not uploaded. Try again.');
  if (size > DOC_MAX_BYTES) throw new Error('That file is too large (15 MB at most).');
  if (size === 0) throw new Error('That file is empty.');
  const id = randomUUID();
  await putDocument({ id, payeeId: plan.payeeId, kind: plan.kind, fileName: plan.fileName, key: plan.key, signedAt: plan.signedAt ?? undefined, note: plan.note ?? undefined, uploadedAt: nowIso, uploadedBy: adminSub }, nowIso);
  if (plan.kind === 'license' && plan.signedAt) await setAgreementSigned(plan.payeeId, plan.signedAt, nowIso);
  return JSON.stringify({ id, agreementSignedAt: plan.kind === 'license' ? plan.signedAt : null });
}

// action 'documentList': this payee's documents, newest first, each with a link that works for five minutes.
export async function documentList(a: any): Promise<string> {
  if (typeof a.payeeId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(a.payeeId)) throw new Error('Not a valid payee.');
  const rows = await documentsOf(a.payeeId);
  const docs = await Promise.all(rows.map(async r => ({ id: r.id, kind: r.kind, fileName: r.fileName, signedAt: r.signedAt ?? null, note: r.note ?? null, uploadedAt: r.uploadedAt, url: await signedDownload(r.key) })));
  return JSON.stringify({ documents: docs });
}
