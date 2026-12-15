import { useQuery } from '@tanstack/react-query';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../../amplify/data/resource';
import { fetchAllPages } from '../../lib/paginate';

// A story's world is the one of its tags whose type is 'universe' (see lib/worlds.ts). This finds it for the
// player: per-story, index-backed (StoryTag by storyId), cached so reopening a story costs nothing.
export function useStoryWorldTag(storyId: string | null | undefined) {
  return useQuery({
    queryKey: ['storyWorldTag', storyId],
    queryFn: async () => {
      const client = generateClient<Schema>();
      const links = await fetchAllPages<any>(token =>
        (client.models.StoryTag as any).listStoryTagByStoryId({ storyId }, { limit: 50, nextToken: token }));
      const tags = await Promise.all((links ?? []).map((l: any) => client.models.Tag.get({ id: l.tagId })));
      const world = tags.map(r => r.data).find((t: any) => t && t.tagType === 'universe');
      return world ? { id: world.id as string, name: (world.name ?? '') as string, isErotic: !!(world as any).isErotic } : null;
    },
    enabled: !!storyId,
    staleTime: 1000 * 60 * 30,
  });
}
