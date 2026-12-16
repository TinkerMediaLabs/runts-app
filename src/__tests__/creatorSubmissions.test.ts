import {
  canStartNew, cleanFields, creatorCanDiscard, creatorCanEdit, creatorCanWithdraw, estimateMinutes, fileTooBig, isOwnKey, MAX_OPEN_PER_CREATOR,
  OPEN_STATUSES, planFile, planTransition, portalStatus, STATUSES, storyPrefill, submissionPrefix, submitProblems, utf8Bytes, wordCount,
  type SubmissionFields,
  eventKind, keyKind, keyVersion, nextVersion, keysToDelete,
} from '../../amplify/functions/creator-submissions/core';

const fields = (over: Partial<SubmissionFields> = {}): SubmissionFields => ({
  title: 'The Long Dark', summary: 'A crew wakes too early.', format: 'SHORT_STORY', pov: 'THIRD_PERSON', genre: 'Science fiction', secondaryGenre: 'Thriller', mood: 'Tense', tone: 'Dark', setting: 'Space station', tags: ['space'],
  universe: null, contentWarnings: [], isErotic: false, aiDisclosure: 'HUMAN', rightsConfirmed: true, termsVersion: '2026-12', authorNote: null, ...over,
});
const ready = { agreementSignedAt: '2026-12-01T00:00:00Z', hasText: true, words: 4000, openCount: 1 };

describe('statuses and who may edit', () => {
  it('lists every status once', () => expect(new Set(STATUSES).size).toBe(STATUSES.length));
  it('the author can edit only a draft or a submission sent back (owner decision: no edits after submission)', () => {
    expect(STATUSES.filter(creatorCanEdit)).toEqual(['DRAFT', 'CHANGES_REQUESTED']);
  });
  it('the author can withdraw while Runts has not decided, and discard only a draft', () => {
    expect(STATUSES.filter(creatorCanWithdraw)).toEqual(['SUBMITTED', 'IN_REVIEW', 'CHANGES_REQUESTED']);
    expect(STATUSES.filter(creatorCanDiscard)).toEqual(['DRAFT']);
  });
  it('open statuses count toward the cap of 5', () => {
    expect(OPEN_STATUSES).toEqual(['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'CHANGES_REQUESTED']);
    expect(canStartNew(MAX_OPEN_PER_CREATOR - 1)).toBe(true);
    expect(canStartNew(MAX_OPEN_PER_CREATOR)).toBe(false);
  });
});

describe('planTransition', () => {
  it('walks the normal path', () => {
    expect(planTransition('creator', 'submit', 'DRAFT')).toEqual({ ok: true, from: 'DRAFT', to: 'SUBMITTED', note: null });
    expect(planTransition('admin', 'startReview', 'SUBMITTED')).toMatchObject({ ok: true, to: 'IN_REVIEW' });
    expect(planTransition('admin', 'accept', 'IN_REVIEW')).toMatchObject({ ok: true, to: 'ACCEPTED' });
    expect(planTransition('admin', 'markInProduction', 'ACCEPTED')).toMatchObject({ ok: true, to: 'IN_PRODUCTION' });
  });
  it('a sent-back submission can be resubmitted', () => {
    expect(planTransition('admin', 'requestChanges', 'IN_REVIEW', 'Tighten the ending.')).toMatchObject({ ok: true, to: 'CHANGES_REQUESTED', note: 'Tighten the ending.' });
    expect(planTransition('creator', 'submit', 'CHANGES_REQUESTED')).toMatchObject({ ok: true, to: 'SUBMITTED' });
  });
  it('requesting changes and declining need a note for the author', () => {
    expect(planTransition('admin', 'requestChanges', 'IN_REVIEW', '  ').ok).toBe(false);
    expect(planTransition('admin', 'decline', 'SUBMITTED').ok).toBe(false);
    expect(planTransition('admin', 'decline', 'SUBMITTED', 'Not a fit for Runts.')).toMatchObject({ ok: true, to: 'DECLINED' });
  });
  it('the wrong person cannot do an action', () => {
    expect(planTransition('creator', 'accept', 'IN_REVIEW').ok).toBe(false);
    expect(planTransition('creator', 'startReview', 'SUBMITTED').ok).toBe(false);
    expect(planTransition('admin', 'submit', 'DRAFT').ok).toBe(false);
    expect(planTransition('admin', 'withdraw', 'SUBMITTED').ok).toBe(false);
  });
  it('refuses moves from the wrong status', () => {
    expect(planTransition('creator', 'submit', 'SUBMITTED').ok).toBe(false);          // no resubmitting while it is with Runts
    expect(planTransition('creator', 'submit', 'ACCEPTED').ok).toBe(false);           // no edits after acceptance
    expect(planTransition('creator', 'withdraw', 'ACCEPTED').ok).toBe(false);
    expect(planTransition('creator', 'withdraw', 'DRAFT').ok).toBe(false);            // a draft is discarded, not withdrawn
    expect(planTransition('admin', 'accept', 'DRAFT').ok).toBe(false);                // Runts never sees a draft
    expect(planTransition('admin', 'markInProduction', 'IN_REVIEW').ok).toBe(false);
    expect(planTransition('admin', 'startReview', 'DECLINED').ok).toBe(false);
  });
  it('refuses unknown or malformed input', () => {
    expect(planTransition('admin', 'delete', 'DRAFT').ok).toBe(false);
    expect(planTransition('admin', 5, 'DRAFT').ok).toBe(false);
    expect(planTransition('admin', 'accept', 'LIVE').ok).toBe(false);
    expect(planTransition('admin', 'accept', undefined).ok).toBe(false);
    expect(planTransition('admin', 'decline', 'SUBMITTED', 'x'.repeat(2001)).ok).toBe(false);
  });
  it('a declined or withdrawn submission is final', () => {
    for (const s of ['DECLINED', 'WITHDRAWN'] as const) {
      for (const a of ['submit', 'withdraw']) expect(planTransition('creator', a, s).ok).toBe(false);
      for (const a of ['startReview', 'requestChanges', 'decline', 'accept', 'markInProduction']) expect(planTransition('admin', a, s, 'note').ok).toBe(false);
    }
  });
});

describe('portalStatus', () => {
  it('shows Live only for an in-production submission whose story is live', () => {
    expect(portalStatus('IN_PRODUCTION', true)).toBe('LIVE');
    expect(portalStatus('IN_PRODUCTION', false)).toBe('IN_PRODUCTION');
    expect(portalStatus('ACCEPTED', true)).toBe('ACCEPTED');
  });
});

describe('cleanFields', () => {
  it('accepts a full set and tidies spacing', () => {
    const r = cleanFields({ title: '  The   Long Dark ', summary: ' Short. ', format: 'NOVELLA', pov: 'FIRST_PERSON', genre: 'Horror', tags: ['a', 'A', ' b '], contentWarnings: ['violence'], isErotic: true, aiDisclosure: 'AI_ASSISTED', rightsConfirmed: true, termsVersion: '2026-12' });
    expect(r).toMatchObject({ ok: true, value: { title: 'The Long Dark', summary: 'Short.', tags: ['a', 'b'], isErotic: true, format: 'NOVELLA' } });
  });
  it('a half-finished draft is fine', () => {
    expect(cleanFields({ title: 'Idea' })).toMatchObject({ ok: true, value: { title: 'Idea', summary: '', tags: [], isErotic: false, rightsConfirmed: false, aiDisclosure: null } });
    expect(cleanFields(undefined).ok).toBe(true);
  });
  it('erotic content is treated like everything else: it only sets a flag', () => {
    expect(cleanFields({ isErotic: true })).toMatchObject({ ok: true, value: { isErotic: true } });
    expect(cleanFields({ isErotic: 'yes' })).toMatchObject({ ok: true, value: { isErotic: false } });       // only a real true counts
  });
  it('rights are confirmed only by a real true', () => {
    expect(cleanFields({ rightsConfirmed: 'true' })).toMatchObject({ ok: true, value: { rightsConfirmed: false } });
  });
  it('refuses over-long and invalid values', () => {
    expect(cleanFields({ title: 'x'.repeat(121) }).ok).toBe(false);
    expect(cleanFields({ summary: 'x'.repeat(601) }).ok).toBe(false);
    expect(cleanFields({ format: 'EPIC' }).ok).toBe(false);
    expect(cleanFields({ pov: 'second' }).ok).toBe(false);
    expect(cleanFields({ aiDisclosure: 'NONE' }).ok).toBe(false);
    expect(cleanFields({ tags: 'space' }).ok).toBe(false);
    expect(cleanFields({ tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }).ok).toBe(false);
    expect(cleanFields({ contentWarnings: ['x'.repeat(41)] }).ok).toBe(false);
    expect(cleanFields({ authorNote: 'x'.repeat(1001) }).ok).toBe(false);
  });
});

describe('words and sizes', () => {
  it('counts words and estimates minutes at 150 a minute', () => {
    expect(wordCount('')).toBe(0);
    expect(wordCount('  one   two\nthree ')).toBe(3);
    expect(estimateMinutes(6750)).toBe(45);
  });
  it('counts bytes, not characters', () => expect(utf8Bytes('é')).toBe(2));
  it('applies the size caps by kind', () => {
    expect(fileTooBig('text', 1024 * 1024)).toBe(false);
    expect(fileTooBig('text', 1024 * 1024 + 1)).toBe(true);
    expect(fileTooBig('docx', 5 * 1024 * 1024 + 1)).toBe(true);
    expect(fileTooBig('cover', 5 * 1024 * 1024)).toBe(false);
  });
});

describe('planFile and keys', () => {
  const base = { payeeId: 'p1', submissionId: 's1' };
  it('builds versioned text and docx keys inside the submission prefix', () => {
    expect(planFile({ ...base, kind: 'text', contentType: 'text/plain', version: 2 })).toEqual({ ok: true, key: 'submissions/p1/s1/v2.txt', contentType: 'text/plain', maxBytes: 1024 * 1024 });
    expect(planFile({ ...base, kind: 'docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', version: 1 })).toMatchObject({ ok: true, key: 'submissions/p1/s1/v1.docx' });
  });
  it('the cover is one file and needs no version', () => {
    expect(planFile({ ...base, kind: 'cover', contentType: 'image/png' })).toMatchObject({ ok: true, key: 'submissions/p1/s1/cover.png' });
  });
  it('refuses other types, bad versions and bad ids', () => {
    expect(planFile({ ...base, kind: 'text', contentType: 'text/html', version: 1 }).ok).toBe(false);
    expect(planFile({ ...base, kind: 'cover', contentType: 'image/svg+xml' }).ok).toBe(false);
    expect(planFile({ ...base, kind: 'cover', contentType: 'audio/mpeg' }).ok).toBe(false);
    expect(planFile({ ...base, kind: 'text', contentType: 'text/plain' }).ok).toBe(false);
    expect(planFile({ ...base, kind: 'text', contentType: 'text/plain', version: 0 }).ok).toBe(false);
    expect(planFile({ ...base, kind: 'text', contentType: 'text/plain', version: 1.5 }).ok).toBe(false);
    expect(planFile({ ...base, kind: 'video', contentType: 'text/plain', version: 1 }).ok).toBe(false);
    expect(planFile({ payeeId: '../x', submissionId: 's1', kind: 'cover', contentType: 'image/png' }).ok).toBe(false);
    expect(planFile({ payeeId: 'p1', submissionId: 's/1', kind: 'cover', contentType: 'image/png' }).ok).toBe(false);
  });
  it('only trusts a key inside its own submission prefix', () => {
    expect(submissionPrefix('p1', 's1')).toBe('submissions/p1/s1/');
    expect(isOwnKey('p1', 's1', 'submissions/p1/s1/v1.txt')).toBe(true);
    expect(isOwnKey('p1', 's1', 'submissions/p2/s1/v1.txt')).toBe(false);          // another creator
    expect(isOwnKey('p1', 's1', 'submissions/p1/s2/v1.txt')).toBe(false);          // another submission
    expect(isOwnKey('p1', 's1', 'stories/p1/s1/v1.txt')).toBe(false);
    expect(isOwnKey('p1', 's1', 'submissions/p1/s1/../s2/v1.txt')).toBe(false);
    expect(isOwnKey('p1', 's1', 'submissions/p1/s1//v1.txt')).toBe(false);
    expect(isOwnKey('p1', 's1', 'submissions/p1/s1/a b.txt')).toBe(false);
    expect(isOwnKey('p1', 's1', 5)).toBe(false);
  });
});

describe('submitProblems', () => {
  it('a complete submission has no problems', () => expect(submitProblems(fields(), ready)).toEqual([]));
  it('needs the signed agreement', () => {
    expect(submitProblems(fields(), { ...ready, agreementSignedAt: null })[0]).toMatch(/signed agreement/);
  });
  it('lists every missing piece in plain language', () => {
    const p = submitProblems(fields({ title: '', summary: '', aiDisclosure: null, rightsConfirmed: false }), { ...ready, hasText: false, words: 0 });
    expect(p).toHaveLength(5);
  });
  it('needs the rights confirmation together with the terms version', () => {
    expect(submitProblems(fields({ termsVersion: null }), ready)).toHaveLength(1);
    expect(submitProblems(fields({ rightsConfirmed: false }), ready)).toHaveLength(1);
  });
  it('refuses a text that is too short, accepts exactly 100 words', () => {
    expect(submitProblems(fields(), { ...ready, words: 99 })[0]).toMatch(/too short/);
    expect(submitProblems(fields(), { ...ready, words: 100 })).toEqual([]);
  });
  it('erotic submissions are not blocked', () => expect(submitProblems(fields({ isErotic: true }), ready)).toEqual([]));
});

describe('storyPrefill', () => {
  it('seeds an unpublished, licensed story run by Runts and paid to the creator', () => {
    const p = storyPrefill(fields({ isErotic: true, universe: 'The Drift', tags: ['space', 'crew'] }), 'Once upon a time.', { payeeId: 'p1', submissionId: 's1' });
    expect(p).toMatchObject({
      title: 'The Long Dark', transcript: 'Once upon a time.', licenseType: 'licensed', live: false, isErotic: true, universeName: 'The Drift',
      suggestedTags: ['space', 'crew'], poolPayeeId: 'p1', poolAudioBy: 'RUNTS', submissionId: 's1', storyFormat: 'SHORT_STORY',
    });
  });
  it('blank choices become empty strings the form understands', () => {
    expect(storyPrefill(fields({ format: null, pov: null }), 't', { payeeId: 'p', submissionId: 's' })).toMatchObject({ storyFormat: '', pov: '' });
  });
});

describe('the author’s tagging ideas are plain text for Runts to use', () => {
  it('keeps them trimmed, blank becomes null, and limits their length', () => {
    const r = cleanFields({ genre: ' Sci-fi ', secondaryGenre: 'Horror', mood: '  Tense ', tone: '', setting: 'Mars  colony' });
    expect(r.ok && r.value).toMatchObject({ genre: 'Sci-fi', secondaryGenre: 'Horror', mood: 'Tense', tone: null, setting: 'Mars colony' });
    for (const k of ['secondaryGenre', 'mood', 'tone', 'setting']) {
      const bad = cleanFields({ [k]: 'x'.repeat(61) });
      expect(bad.ok).toBe(false);
    }
  });
  it('is passed to the story form as suggestions only, never as the story’s tags', () => {
    const p = storyPrefill(fields(), 't', { payeeId: 'p', submissionId: 's' });
    expect(p).toMatchObject({ suggestedGenre: 'Science fiction', suggestedSecondary: 'Thriller', suggestedMood: 'Tense', suggestedTone: 'Dark', suggestedSetting: 'Space station', suggestedTags: ['space'] });
    expect(p).not.toHaveProperty('tags');
  });
});

describe('events, versions and cleanup', () => {
  it('names each event for the timeline', () => {
    expect(eventKind('submit', 'DRAFT')).toBe('submitted');
    expect(eventKind('submit', 'CHANGES_REQUESTED')).toBe('resubmitted');
    expect(eventKind('requestChanges', 'IN_REVIEW')).toBe('changes_requested');
    expect(eventKind('markInProduction', 'ACCEPTED')).toBe('in_production');
  });
  it('reads the version and kind from a key', () => {
    expect(keyVersion('submissions/p/s/v3.txt')).toBe(3);
    expect(keyVersion('submissions/p/s/v12.docx')).toBe(12);
    expect(keyVersion('submissions/p/s/cover.png')).toBeNull();
    expect(keyVersion('submissions/p/s/v100.txt')).toBeNull();
    expect(keyKind('submissions/p/s/v1.txt')).toBe('text');
    expect(keyKind('submissions/p/s/v1.docx')).toBe('docx');
    expect(keyKind('submissions/p/s/cover.webp')).toBe('cover');
    expect(keyKind('submissions/p/s/notes.pdf')).toBeNull();
  });
  it('the next version is one more than the saved one', () => {
    expect(nextVersion(undefined)).toBe(1);
    expect(nextVersion(null)).toBe(1);
    expect(nextVersion(0)).toBe(1);
    expect(nextVersion(4)).toBe(5);
  });
  it('lists every file a discarded draft leaves behind', () => {
    expect(keysToDelete('p1', 's1', { version: 2, originalKey: 'submissions/p1/s1/v2.docx', coverKey: 'submissions/p1/s1/cover.png' })).toEqual([
      'submissions/p1/s1/v1.txt', 'submissions/p1/s1/v2.txt', 'submissions/p1/s1/v2.docx', 'submissions/p1/s1/cover.png',
    ]);
    expect(keysToDelete('p1', 's1', {})).toEqual([]);
  });
});
