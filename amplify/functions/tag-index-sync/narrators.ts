// The "live stories of a narrator" index keys on a StoryNarrator link row, the same way StoryTag carries
// liveTagId/publishedAt. liveNarratorId = the narrator's id while the story is live, otherwise undefined (the
// attribute is removed: sparse index, so drafts are simply not in it). publishedAt copies the story's, so
// `byLiveNarratorAndPublishedAt` answers "live stories narrated by X, newest first" as one exact indexed query.
export type NarratorLinkKeys = { liveNarratorId: string | undefined; publishedAt: string | undefined };

export function narratorLinkKeysOf(
  link: { narratorId?: string | null } | null | undefined,
  story: { live?: unknown; publishedAt?: unknown } | null | undefined,
): NarratorLinkKeys {
  const live = story?.live === 'true';
  const narratorId = typeof link?.narratorId === 'string' && link.narratorId ? link.narratorId : undefined;
  const pub = typeof story?.publishedAt === 'string' && story.publishedAt ? story.publishedAt : undefined;
  return { liveNarratorId: live ? narratorId : undefined, publishedAt: pub };
}

// True when the stored link row already has the right keys (so no write is needed and the MODIFY our own write causes ends the chain).
export function narratorLinkInSync(
  link: { liveNarratorId?: unknown; publishedAt?: unknown } | null | undefined,
  want: NarratorLinkKeys,
): boolean {
  return (link?.liveNarratorId ?? undefined) === want.liveNarratorId && (link?.publishedAt ?? undefined) === want.publishedAt;
}
