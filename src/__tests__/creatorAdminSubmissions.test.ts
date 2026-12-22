jest.mock('../../amplify/functions/shared/mfa', () => ({ requireMfa: jest.fn(), requireAdminMfa: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../amplify/functions/creator-submissions/store', () => ({ getSubmission: jest.fn(), listEvents: jest.fn(), updateSubmission: jest.fn() }));
jest.mock('../../amplify/functions/creator-submissions/files', () => ({ readText: jest.fn(), signedDownload: jest.fn() }));
jest.mock('../../amplify/functions/creator-admin/store', () => ({
  payeeRow: jest.fn(), readStoryPayee: jest.fn(), writeStoryPayee: jest.fn(),
  addToCreatorGroup: jest.fn(), createLogin: jest.fn(), emailBelongsToOtherPayee: jest.fn(), loginOfPayee: jest.fn(), saveLink: jest.fn(), usersByEmail: jest.fn(),
}));
import * as subs from '../../amplify/functions/creator-submissions/store';
import * as files from '../../amplify/functions/creator-submissions/files';
import * as admin from '../../amplify/functions/creator-admin/store';
import { handler } from '../../amplify/functions/creator-admin/handler';

const S = subs as jest.Mocked<typeof subs>;
const F = files as jest.Mocked<typeof files>;
const A = admin as jest.Mocked<typeof admin>;
const call = (args: any, groups: string[] = ['admin']) => handler({ identity: { groups }, arguments: args });
const row = (over: any = {}) => ({
  id: 's1', payeeId: 'p1', status: 'SUBMITTED', createdIso: '2026-12-01T00:00:00Z', version: 1, title: 'The Long Dark', summary: 'A crew wakes early.',
  aiDisclosure: 'HUMAN', rightsConfirmed: true, termsVersion: '2026-12', textKey: 'submissions/p1/s1/v1.txt', words: 500, ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  S.updateSubmission.mockResolvedValue(true);
  S.listEvents.mockResolvedValue([]);
  A.payeeRow.mockResolvedValue({ id: 'p1', name: 'Ada Author', email: 'ada@example.com' });
  A.readStoryPayee.mockResolvedValue({ exists: true, payeeId: null });
  A.writeStoryPayee.mockResolvedValue(true);
});

describe('who may call', () => {
  it('admins only', async () => {
    for (const action of ['submissionRead', 'submissionAct', 'submissionLink']) await expect(call({ action, submissionId: 's1' }, ['creator'])).rejects.toThrow('Admins only');
    expect(S.getSubmission).not.toHaveBeenCalled();
  });
});

describe('submissionRead', () => {
  it('returns the text, files, history and the story prefill', async () => {
    S.getSubmission.mockResolvedValue(row({ originalKey: 'submissions/p1/s1/v1.docx', coverKey: 'submissions/p1/s1/cover.png', isErotic: true, format: 'SHORT_STORY' }) as any);
    F.readText.mockResolvedValue('Once upon a time.');
    F.signedDownload.mockImplementation(async k => `https://signed/${k}`);
    S.listEvents.mockResolvedValue([{ at: '2', kind: 'b' }, { at: '1', kind: 'a' }] as any);
    const out = JSON.parse(await call({ action: 'submissionRead', submissionId: 's1' }));
    expect(out.payeeName).toBe('Ada Author');
    expect(out.text).toBe('Once upon a time.');
    expect(out.originalUrl).toBe('https://signed/submissions/p1/s1/v1.docx');
    expect(out.events.map((e: any) => e.kind)).toEqual(['a', 'b']);
    expect(out.prefill).toMatchObject({ licenseType: 'licensed', live: false, poolPayeeId: 'p1', poolAudioBy: 'RUNTS', isErotic: true, transcript: 'Once upon a time.', submissionId: 's1' });
  });
  it('refuses a missing or malformed id', async () => {
    S.getSubmission.mockResolvedValue(null);
    await expect(call({ action: 'submissionRead', submissionId: 's1' })).rejects.toThrow('does not exist');
    await expect(call({ action: 'submissionRead', submissionId: '../x' })).rejects.toThrow('Not a valid submission');
  });
});

describe('submissionAct', () => {
  it('starts a review', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    expect(JSON.parse(await call({ action: 'submissionAct', submissionId: 's1', op: 'startReview' }))).toEqual({ id: 's1', status: 'IN_REVIEW' });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', { status: 'SUBMITTED', version: 1 }, { status: 'IN_REVIEW' }, expect.any(String),
      expect.objectContaining({ actor: 'admin', kind: 'review_started', fromStatus: 'SUBMITTED', toStatus: 'IN_REVIEW' }));
  });
  it('needs a note to request changes or decline, and keeps the note for the author', async () => {
    S.getSubmission.mockResolvedValue(row({ status: 'IN_REVIEW' }) as any);
    await expect(call({ action: 'submissionAct', submissionId: 's1', op: 'requestChanges' })).rejects.toThrow('Add a note');
    await expect(call({ action: 'submissionAct', submissionId: 's1', op: 'decline', note: '  ' })).rejects.toThrow('Add a note');
    await call({ action: 'submissionAct', submissionId: 's1', op: 'requestChanges', note: 'Tighten the ending.' });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', expect.anything(), { status: 'CHANGES_REQUESTED' }, expect.any(String), expect.objectContaining({ kind: 'changes_requested', note: 'Tighten the ending.' }));
  });
  it('accepts from submitted or in review, and not from a draft or after a decline', async () => {
    S.getSubmission.mockResolvedValue(row({ status: 'IN_REVIEW' }) as any);
    expect(JSON.parse(await call({ action: 'submissionAct', submissionId: 's1', op: 'accept' })).status).toBe('ACCEPTED');
    for (const status of ['DRAFT', 'DECLINED', 'WITHDRAWN', 'IN_PRODUCTION']) {
      S.getSubmission.mockResolvedValue(row({ status }) as any);
      await expect(call({ action: 'submissionAct', submissionId: 's1', op: 'accept' })).rejects.toThrow('cannot be done');
    }
  });
  it('does not allow creator actions or markInProduction here', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    for (const op of ['submit', 'withdraw', 'markInProduction', 'nope']) await expect(call({ action: 'submissionAct', submissionId: 's1', op })).rejects.toThrow('Unknown review action');
  });
  it('tries again if the row changed, then asks to retry', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    S.updateSubmission.mockResolvedValue(false);
    await expect(call({ action: 'submissionAct', submissionId: 's1', op: 'startReview' })).rejects.toThrow('changed while saving');
    expect(S.updateSubmission).toHaveBeenCalledTimes(3);
  });
});

describe('submissionLink', () => {
  it('links an accepted submission to its story, moves to in production and makes the author the payee', async () => {
    S.getSubmission.mockResolvedValue(row({ status: 'ACCEPTED' }) as any);
    expect(JSON.parse(await call({ action: 'submissionLink', submissionId: 's1', storyId: 'st1' }))).toEqual({ id: 's1', status: 'IN_PRODUCTION', storyId: 'st1' });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', { status: 'ACCEPTED', version: 1 }, { status: 'IN_PRODUCTION', storyId: 'st1' }, expect.any(String), expect.objectContaining({ kind: 'in_production' }));
    expect(A.writeStoryPayee).toHaveBeenCalledWith(expect.objectContaining({ storyId: 'st1', oldPayeeId: null, payeeId: 'p1', audioBy: 'RUNTS' }));
  });
  it('does not rewrite the payee when it is already the author', async () => {
    S.getSubmission.mockResolvedValue(row({ status: 'ACCEPTED' }) as any);
    A.readStoryPayee.mockResolvedValue({ exists: true, payeeId: 'p1' });
    await call({ action: 'submissionLink', submissionId: 's1', storyId: 'st1' });
    expect(A.writeStoryPayee).not.toHaveBeenCalled();
  });
  it('refuses a story that does not exist, has someone else as payee, or a submission not yet accepted', async () => {
    S.getSubmission.mockResolvedValue(row({ status: 'ACCEPTED' }) as any);
    A.readStoryPayee.mockResolvedValue({ exists: false, payeeId: null });
    await expect(call({ action: 'submissionLink', submissionId: 's1', storyId: 'st1' })).rejects.toThrow('story does not exist');
    A.readStoryPayee.mockResolvedValue({ exists: true, payeeId: 'p2' });
    await expect(call({ action: 'submissionLink', submissionId: 's1', storyId: 'st1' })).rejects.toThrow('different payee');
    A.readStoryPayee.mockResolvedValue({ exists: true, payeeId: null });
    S.getSubmission.mockResolvedValue(row({ status: 'IN_REVIEW' }) as any);
    await expect(call({ action: 'submissionLink', submissionId: 's1', storyId: 'st1' })).rejects.toThrow('cannot be done');
    S.getSubmission.mockResolvedValue(row({ status: 'ACCEPTED', storyId: 'other' }) as any);
    await expect(call({ action: 'submissionLink', submissionId: 's1', storyId: 'st1' })).rejects.toThrow('already linked');
    expect(S.updateSubmission).not.toHaveBeenCalled();
  });
});
