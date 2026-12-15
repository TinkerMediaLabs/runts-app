import { narratorLinkKeysOf, narratorLinkInSync } from '../../amplify/functions/tag-index-sync/narrators';
import { countFieldOf } from '../../amplify/functions/follow-count-aggregator/handler';

describe('narratorLinkKeysOf (live narrator index keys)', () => {
  const link = { narratorId: 'n1' };

  it('carries the narrator id and publishedAt while the story is live', () => {
    expect(narratorLinkKeysOf(link, { live: 'true', publishedAt: '2026-01-02T00:00:00.000Z' }))
      .toEqual({ liveNarratorId: 'n1', publishedAt: '2026-01-02T00:00:00.000Z' });
  });

  it('drops liveNarratorId (sparse) when the story is a draft, but keeps publishedAt', () => {
    expect(narratorLinkKeysOf(link, { live: 'false', publishedAt: '2026-01-02T00:00:00.000Z' }))
      .toEqual({ liveNarratorId: undefined, publishedAt: '2026-01-02T00:00:00.000Z' });
  });

  it('treats a missing or odd live flag as not live', () => {
    expect(narratorLinkKeysOf(link, { publishedAt: 'x' }).liveNarratorId).toBeUndefined();
    expect(narratorLinkKeysOf(link, { live: true, publishedAt: 'x' }).liveNarratorId).toBeUndefined();
  });

  it('has no keys when the link or story is missing, and ignores blank values', () => {
    expect(narratorLinkKeysOf(null, { live: 'true', publishedAt: 'x' })).toEqual({ liveNarratorId: undefined, publishedAt: 'x' });
    expect(narratorLinkKeysOf({ narratorId: '' }, { live: 'true' }).liveNarratorId).toBeUndefined();
    expect(narratorLinkKeysOf(link, null)).toEqual({ liveNarratorId: undefined, publishedAt: undefined });
    expect(narratorLinkKeysOf(link, { live: 'true', publishedAt: '' }).publishedAt).toBeUndefined();
  });
});

describe('narratorLinkInSync (skip the write when the row is already right)', () => {
  const want = { liveNarratorId: 'n1', publishedAt: 'p' };
  it('is true only when both keys match', () => {
    expect(narratorLinkInSync({ liveNarratorId: 'n1', publishedAt: 'p' }, want)).toBe(true);
    expect(narratorLinkInSync({ liveNarratorId: 'n1' }, want)).toBe(false);
    expect(narratorLinkInSync({ liveNarratorId: 'n2', publishedAt: 'p' }, want)).toBe(false);
    expect(narratorLinkInSync({}, { liveNarratorId: undefined, publishedAt: undefined })).toBe(true);
    expect(narratorLinkInSync({ liveNarratorId: 'n1', publishedAt: 'p' }, { liveNarratorId: undefined, publishedAt: 'p' })).toBe(false);
  });
});

describe('countFieldOf (which User count a follow stream record changes)', () => {
  const narr = 'UserFollowedNarrator-abc-NONE';
  it('counts narrator-table records toward followedNarratorCount', () => {
    expect(countFieldOf(`arn:aws:dynamodb:us-east-2:1:table/${narr}/stream/2026`, narr)).toBe('followedNarratorCount');
  });
  it('counts everything else (the author table) toward followedAuthorCount', () => {
    expect(countFieldOf('arn:aws:dynamodb:us-east-2:1:table/UserFollowedAuthor-abc-NONE/stream/2026', narr)).toBe('followedAuthorCount');
    expect(countFieldOf(undefined, narr)).toBe('followedAuthorCount');
  });
  it('falls back to authors when the narrator table name is not configured', () => {
    expect(countFieldOf(`arn:aws:dynamodb:us-east-2:1:table/${narr}/stream/2026`, '')).toBe('followedAuthorCount');
  });
});
