jest.mock('../../amplify/functions/creator-submissions/store', () => ({
  createSubmission: jest.fn(), deleteDraft: jest.fn(), getSubmission: jest.fn(), listEvents: jest.fn(), listSubmissions: jest.fn(),
  liveStories: jest.fn(), payeeIdOfLogin: jest.fn(), readPayee: jest.fn(), updateSubmission: jest.fn(),
}));
jest.mock('../../amplify/functions/creator-submissions/files', () => ({
  deleteFiles: jest.fn(), fileSize: jest.fn(), readText: jest.fn(), signedUpload: jest.fn(),
}));
jest.mock('../../amplify/functions/shared/mfa', () => ({ requireMfa: jest.fn() }));
import * as mfa from '../../amplify/functions/shared/mfa';
import * as store from '../../amplify/functions/creator-submissions/store';
import * as files from '../../amplify/functions/creator-submissions/files';
import { handler } from '../../amplify/functions/creator-submissions/handler';

const M = mfa as jest.Mocked<typeof mfa>;
const S = store as jest.Mocked<typeof store>;
const F = files as jest.Mocked<typeof files>;
const me = { groups: ['creator'], sub: 'sub-1' };
const call = (args: any, identity: any = me) => handler({ identity, arguments: args });
const row = (over: any = {}) => ({ id: 's1', payeeId: 'p1', status: 'DRAFT', createdIso: '2026-12-01T00:00:00Z', version: 0, ...over });
const ready = (over: any = {}) => row({
  title: 'The Long Dark', summary: 'A crew wakes early.', aiDisclosure: 'HUMAN', rightsConfirmed: true, termsVersion: '2026-12', textKey: 'submissions/p1/s1/v1.txt', words: 500, version: 1, ...over,
});
const input = (o: any) => JSON.stringify(o);

beforeEach(() => {
  jest.resetAllMocks();
  M.requireMfa.mockResolvedValue(undefined);
  S.payeeIdOfLogin.mockResolvedValue('p1');
  S.readPayee.mockResolvedValue({ id: 'p1', agreementSignedAt: '2026-12-01T00:00:00Z' });
  S.listSubmissions.mockResolvedValue([]);
  S.liveStories.mockResolvedValue(new Set());
  S.listEvents.mockResolvedValue([]);
  S.createSubmission.mockResolvedValue(true);
  S.updateSubmission.mockResolvedValue(true);
  S.deleteDraft.mockResolvedValue(true);
  F.signedUpload.mockResolvedValue('https://signed.example/upload');
});

describe('who may call', () => {
  it('creators only, before reading anything', async () => {
    await expect(call({ action: 'list' }, { groups: ['admin'], sub: 'x' })).rejects.toThrow('Creators only');
    await expect(call({ action: 'list' }, { groups: ['creator'] })).rejects.toThrow('Creators only');
    await expect(call({ action: 'list' }, null)).rejects.toThrow('Creators only');
    expect(S.payeeIdOfLogin).not.toHaveBeenCalled();
  });
  it('a login that is not linked to a payee gets nothing', async () => {
    S.payeeIdOfLogin.mockResolvedValue(null);
    await expect(call({ action: 'list' })).rejects.toThrow('not linked to a payee');
    S.payeeIdOfLogin.mockResolvedValue('p1'); S.readPayee.mockResolvedValue(null);
    await expect(call({ action: 'list' })).rejects.toThrow('not linked to a payee');
  });
  it('does nothing until two-step sign-in is on, and checks it before reading anything', async () => {
    M.requireMfa.mockRejectedValue(new Error('MFA_REQUIRED: Turn on two-step sign-in in the creator portal first.'));
    await expect(call({ action: 'list' })).rejects.toThrow('MFA_REQUIRED');
    expect(M.requireMfa).toHaveBeenCalledWith('sub-1');
    expect(S.payeeIdOfLogin).not.toHaveBeenCalled();
  });
  it('refuses an unknown action', async () => expect(call({ action: 'delete' })).rejects.toThrow('Unknown action'));
});

describe('list and get', () => {
  it('lists the creator’s own submissions with the open count and whether they may start another', async () => {
    S.listSubmissions.mockResolvedValue([row({ status: 'DRAFT' }), row({ id: 's2', status: 'DECLINED' }), row({ id: 's3', status: 'IN_PRODUCTION', storyId: 'st1' })] as any);
    S.liveStories.mockResolvedValue(new Set(['st1']));
    const out = JSON.parse(await call({ action: 'list' }));
    expect(out.openCount).toBe(1);
    expect(out.canStartNew).toBe(true);
    expect(out.agreementSigned).toBe(true);
    expect(out.submissions.map((s: any) => s.status)).toEqual(['DRAFT', 'DECLINED', 'LIVE']);
    expect(S.listSubmissions).toHaveBeenCalledWith('p1');
  });
  it('cannot start another at the cap of 5 open', async () => {
    S.listSubmissions.mockResolvedValue(Array.from({ length: 5 }, (_, i) => row({ id: `s${i}`, status: 'SUBMITTED' })) as any);
    expect(JSON.parse(await call({ action: 'list' })).canStartNew).toBe(false);
  });
  it('get returns the text and the history, oldest first', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'CHANGES_REQUESTED' }) as any);
    F.readText.mockResolvedValue('Once upon a time.');
    S.listEvents.mockResolvedValue([
      { id: 'e2', submissionId: 's1', at: '2026-12-03', actor: 'admin', kind: 'changes_requested', note: 'Tighten the ending.' },
      { id: 'e1', submissionId: 's1', at: '2026-12-02', actor: 'creator', kind: 'submitted' },
    ] as any);
    const out = JSON.parse(await call({ action: 'get', id: 's1' }));
    expect(out.text).toBe('Once upon a time.');
    expect(out.events.map((e: any) => e.kind)).toEqual(['submitted', 'changes_requested']);
    expect(out.events[1].note).toBe('Tighten the ending.');
    expect(out.canEdit).toBe(true);
  });
  it('another creator’s submission looks like it does not exist', async () => {
    S.getSubmission.mockResolvedValue(row({ payeeId: 'someone-else' }) as any);
    await expect(call({ action: 'get', id: 's1' })).rejects.toThrow('was not found');
    S.getSubmission.mockResolvedValue(null);
    await expect(call({ action: 'get', id: 's1' })).rejects.toThrow('was not found');
    await expect(call({ action: 'get', id: '../x' })).rejects.toThrow('Not a valid submission');
  });
});

describe('save', () => {
  it('starts a draft from the form fields', async () => {
    S.getSubmission.mockResolvedValue(row({ title: 'Idea' }) as any);
    const out = JSON.parse(await call({ action: 'save', input: input({ fields: { title: 'Idea', isErotic: true } }) }));
    expect(S.createSubmission).toHaveBeenCalledWith(expect.objectContaining({ payeeId: 'p1', status: 'DRAFT', version: 0 }), expect.any(String));
    expect(S.updateSubmission).toHaveBeenCalledWith(expect.any(String), { status: 'DRAFT', version: 0 }, expect.objectContaining({ title: 'Idea', isErotic: true }), expect.any(String));
    expect(out.title).toBe('Idea');
  });
  it('refuses a new draft at the cap', async () => {
    S.listSubmissions.mockResolvedValue(Array.from({ length: 5 }, (_, i) => row({ id: `s${i}`, status: 'IN_REVIEW' })) as any);
    await expect(call({ action: 'save', input: input({ fields: { title: 'x' } }) })).rejects.toThrow('too many open');
    expect(S.createSubmission).not.toHaveBeenCalled();
  });
  it('no edits once submitted, in review, accepted, in production, declined or withdrawn', async () => {
    for (const status of ['SUBMITTED', 'IN_REVIEW', 'ACCEPTED', 'IN_PRODUCTION', 'DECLINED', 'WITHDRAWN']) {
      S.getSubmission.mockResolvedValue(row({ status }) as any);
      await expect(call({ action: 'save', id: 's1', input: input({ fields: { title: 'x' } }) })).rejects.toThrow('can no longer be edited');
    }
    expect(S.updateSubmission).not.toHaveBeenCalled();
  });
  it('a submission sent back for changes can be edited', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'CHANGES_REQUESTED' }) as any);
    await call({ action: 'save', id: 's1', input: input({ fields: { title: 'Better' } }) });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', { status: 'CHANGES_REQUESTED', version: 1 }, expect.objectContaining({ title: 'Better' }), expect.any(String));
  });
  it('stores a new text version: counts the words and moves the version on', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    F.fileSize.mockResolvedValue(30); F.readText.mockResolvedValue('one two three four');
    await call({ action: 'save', id: 's1', input: input({ fields: { title: 't' }, textKey: 'submissions/p1/s1/v1.txt' }) });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', { status: 'DRAFT', version: 0 }, expect.objectContaining({ textKey: 'submissions/p1/s1/v1.txt', words: 4, version: 1 }), expect.any(String));
  });
  it('refuses a text key that is not this submission’s next version', async () => {
    S.getSubmission.mockResolvedValue(row({ version: 1 }) as any);
    for (const textKey of ['submissions/p1/s1/v1.txt', 'submissions/p1/s1/v3.txt', 'submissions/p2/s1/v2.txt', 'submissions/p1/s2/v2.txt', 'stories/x/v2.txt', 'submissions/p1/s1/v2.docx']) {
      await expect(call({ action: 'save', id: 's1', input: input({ fields: { title: 't' }, textKey }) })).rejects.toThrow('does not belong');
    }
    expect(S.updateSubmission).not.toHaveBeenCalled();
  });
  it('refuses and deletes a text that was never uploaded or is over 1 MB', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    F.fileSize.mockResolvedValue(null);
    await expect(call({ action: 'save', id: 's1', input: input({ fields: {}, textKey: 'submissions/p1/s1/v1.txt' }) })).rejects.toThrow('not uploaded');
    F.fileSize.mockResolvedValue(1024 * 1024 + 1);
    await expect(call({ action: 'save', id: 's1', input: input({ fields: {}, textKey: 'submissions/p1/s1/v1.txt' }) })).rejects.toThrow('too long');
    expect(F.deleteFiles).toHaveBeenCalledWith(['submissions/p1/s1/v1.txt']);
    expect(S.updateSubmission).not.toHaveBeenCalled();
  });
  it('keeps the uploaded .docx as submitted, and a cover', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    F.fileSize.mockResolvedValue(1000);
    await call({ action: 'save', id: 's1', input: input({ fields: {}, originalKey: 'submissions/p1/s1/v1.docx', coverKey: 'submissions/p1/s1/cover.png' }) });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', expect.anything(), expect.objectContaining({ originalKey: 'submissions/p1/s1/v1.docx', originalKind: 'docx', coverKey: 'submissions/p1/s1/cover.png' }), expect.any(String));
  });
  it('saves the author’s tagging ideas as plain text', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    await call({ action: 'save', id: 's1', input: input({ fields: { genre: 'Sci-fi', secondaryGenre: 'Horror', mood: 'Tense', tone: 'Dark', setting: 'Mars' } }) });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', expect.anything(), expect.objectContaining({ genre: 'Sci-fi', secondaryGenre: 'Horror', mood: 'Tense', tone: 'Dark', setting: 'Mars' }), expect.any(String));
  });
  it('refuses bad fields and unreadable input', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    await expect(call({ action: 'save', id: 's1', input: input({ fields: { format: 'EPIC' } }) })).rejects.toThrow('not a valid choice');
    await expect(call({ action: 'save', id: 's1', input: 'not json' })).rejects.toThrow('Could not read');
    await expect(call({ action: 'save', id: 's1' })).rejects.toThrow('Could not read');
  });
  it('says so when the submission changed during the save', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    S.updateSubmission.mockResolvedValue(false);
    await expect(call({ action: 'save', id: 's1', input: input({ fields: { title: 'x' } }) })).rejects.toThrow('changed while saving');
  });
  it('rights confirmation records when it was given', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    await call({ action: 'save', id: 's1', input: input({ fields: { rightsConfirmed: true, termsVersion: '2026-12' } }) });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', expect.anything(), expect.objectContaining({ rightsConfirmed: true, rightsConfirmedAt: expect.any(String), termsVersion: '2026-12' }), expect.any(String));
  });
});

describe('uploadUrl', () => {
  it('hands out a link for the next version inside the submission’s own folder', async () => {
    S.getSubmission.mockResolvedValue(row({ version: 1 }) as any);
    const out = JSON.parse(await call({ action: 'uploadUrl', id: 's1', kind: 'text', contentType: 'text/plain' }));
    expect(out).toEqual({ key: 'submissions/p1/s1/v2.txt', url: 'https://signed.example/upload', maxBytes: 1024 * 1024 });
    expect(F.signedUpload).toHaveBeenCalledWith('submissions/p1/s1/v2.txt', 'text/plain');
  });
  it('refuses other file types, and a submission that can no longer be edited', async () => {
    S.getSubmission.mockResolvedValue(row() as any);
    await expect(call({ action: 'uploadUrl', id: 's1', kind: 'text', contentType: 'text/html' })).rejects.toThrow('not allowed');
    await expect(call({ action: 'uploadUrl', id: 's1', kind: 'cover', contentType: 'audio/mpeg' })).rejects.toThrow('not allowed');
    S.getSubmission.mockResolvedValue(row({ status: 'SUBMITTED' }) as any);
    await expect(call({ action: 'uploadUrl', id: 's1', kind: 'text', contentType: 'text/plain' })).rejects.toThrow('can no longer be edited');
    expect(F.signedUpload).not.toHaveBeenCalled();
  });
});

describe('submit and withdraw', () => {
  it('submits a complete draft and records the event', async () => {
    S.getSubmission.mockResolvedValueOnce(ready() as any).mockResolvedValueOnce(ready({ status: 'SUBMITTED' }) as any);
    const out = JSON.parse(await call({ action: 'submit', id: 's1' }));
    expect(out.status).toBe('SUBMITTED');
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', { status: 'DRAFT', version: 1 }, expect.objectContaining({ status: 'SUBMITTED', submittedAt: expect.any(String) }), expect.any(String),
      expect.objectContaining({ actor: 'creator', kind: 'submitted', fromStatus: 'DRAFT', toStatus: 'SUBMITTED', version: 1 }));
  });
  it('a resubmission after changes keeps the first submitted date and is logged as resubmitted', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'CHANGES_REQUESTED', submittedAt: '2026-12-02T00:00:00Z' }) as any);
    await call({ action: 'submit', id: 's1' });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', expect.anything(), expect.objectContaining({ submittedAt: '2026-12-02T00:00:00Z' }), expect.any(String), expect.objectContaining({ kind: 'resubmitted' }));
  });
  it('says what is missing, and writes nothing', async () => {
    S.getSubmission.mockResolvedValue(ready({ title: '', textKey: undefined, words: 0 }) as any);
    await expect(call({ action: 'submit', id: 's1' })).rejects.toThrow(/title|Paste/);
    S.getSubmission.mockResolvedValue(ready({ words: 99 }) as any);
    await expect(call({ action: 'submit', id: 's1' })).rejects.toThrow('too short');
    S.getSubmission.mockResolvedValue(ready({ rightsConfirmed: false }) as any);
    await expect(call({ action: 'submit', id: 's1' })).rejects.toThrow('Confirm that you own the rights');
    expect(S.updateSubmission).not.toHaveBeenCalled();
  });
  it('needs the signed agreement on file', async () => {
    S.readPayee.mockResolvedValue({ id: 'p1', agreementSignedAt: null });
    S.getSubmission.mockResolvedValue(ready() as any);
    await expect(call({ action: 'submit', id: 's1' })).rejects.toThrow('signed agreement');
    expect(S.updateSubmission).not.toHaveBeenCalled();
  });
  it('cannot submit what is already with Runts', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'IN_REVIEW' }) as any);
    await expect(call({ action: 'submit', id: 's1' })).rejects.toThrow('cannot be done');
  });
  it('withdraws while Runts has not decided, with an optional note', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'IN_REVIEW' }) as any);
    await call({ action: 'withdraw', id: 's1', note: 'Found a problem.' });
    expect(S.updateSubmission).toHaveBeenCalledWith('s1', expect.anything(), { status: 'WITHDRAWN' }, expect.any(String), expect.objectContaining({ kind: 'withdrawn', note: 'Found a problem.' }));
  });
  it('cannot withdraw once accepted', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'ACCEPTED' }) as any);
    await expect(call({ action: 'withdraw', id: 's1' })).rejects.toThrow('cannot be done');
  });
  it('tries once more if the row changed, then asks the creator to reload', async () => {
    S.getSubmission.mockResolvedValue(ready() as any);
    S.updateSubmission.mockResolvedValue(false);
    await expect(call({ action: 'submit', id: 's1' })).rejects.toThrow('changed while saving');
    expect(S.updateSubmission).toHaveBeenCalledTimes(2);
  });
});

describe('discard', () => {
  it('deletes a draft and its files', async () => {
    S.getSubmission.mockResolvedValue(ready({ originalKey: 'submissions/p1/s1/v1.docx', version: 1 }) as any);
    expect(JSON.parse(await call({ action: 'discard', id: 's1' }))).toEqual({ id: 's1', deleted: true });
    expect(S.deleteDraft).toHaveBeenCalledWith('s1', 'p1');
    expect(F.deleteFiles).toHaveBeenCalledWith(['submissions/p1/s1/v1.txt', 'submissions/p1/s1/v1.docx']);
  });
  it('only a draft can be deleted', async () => {
    S.getSubmission.mockResolvedValue(ready({ status: 'SUBMITTED' }) as any);
    await expect(call({ action: 'discard', id: 's1' })).rejects.toThrow('Only a draft');
    expect(S.deleteDraft).not.toHaveBeenCalled();
    expect(F.deleteFiles).not.toHaveBeenCalled();
  });
  it('deletes no files if the draft changed first', async () => {
    S.getSubmission.mockResolvedValue(ready() as any);
    S.deleteDraft.mockResolvedValue(false);
    await expect(call({ action: 'discard', id: 's1' })).rejects.toThrow('changed');
    expect(F.deleteFiles).not.toHaveBeenCalled();
  });
});
