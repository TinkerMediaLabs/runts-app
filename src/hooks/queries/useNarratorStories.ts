import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../../amplify/data/resource';
import { fetchAllPages } from '../../lib/paginate';

// Live stories narrated by one narrator, newest first, paged. One indexed query on StoryNarrator
// (byLiveNarratorAndPublishedAt: only live stories' links carry liveNarratorId, kept by tag-index-sync), then one
// get per story on the page. The same shape as useStoriesByAuthorPaginated, so the profile screen treats both alike.
export function useStoriesByNarratorPaginated(narratorId: string, pageSize: number = 20) {
  return useInfiniteQuery({
    queryKey: ['stories', 'narrator', 'paginated', narratorId, pageSize],
    queryFn: async ({ pageParam }: { pageParam: string | null }) => {
      const client = generateClient<Schema>();
      const { data, errors, nextToken } = await (client.models.StoryNarrator as any).listStoryNarratorByLiveNarratorIdAndPublishedAt(
        { liveNarratorId: narratorId },
        { sortDirection: 'DESC', limit: pageSize, nextToken: pageParam ?? undefined },
      );
      if (errors) throw new Error(errors[0].message);
      const stories = await Promise.all((data ?? []).map((l: any) => client.models.Story.get({ id: l.storyId })));
      return { items: stories.map(r => r.data).filter(Boolean) as any[], nextToken: (nextToken ?? null) as string | null };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextToken,
    enabled: !!narratorId,
    staleTime: 1000 * 60 * 5,
  });
}

// The narrators of ONE story with their ids (so each name can open that narrator's page): index query by storyId,
// then a get per narrator. A story can have several; the order is the order the links were saved.
export function useStoryNarrators(storyId: string | null | undefined) {
  return useQuery({
    queryKey: ['storyNarrators', storyId],
    queryFn: async () => {
      const client = generateClient<Schema>();
      const links = await fetchAllPages<any>(token =>
        client.models.StoryNarrator.listStoryNarratorByStoryId(
          { storyId: storyId as string }, { limit: 50, nextToken: token }) as any);
      const ids = [...new Set(links.map(l => l.narratorId as string))];
      const results = await Promise.all(ids.map(id => client.models.Narrator.get({ id })));
      return results.map((r, i) => ({ id: ids[i], name: r.data?.name ?? '' })).filter(n => n.name);
    },
    enabled: !!storyId,
    staleTime: 1000 * 60 * 10,
  });
}
