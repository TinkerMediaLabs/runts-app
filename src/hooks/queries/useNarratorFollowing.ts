import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { generateClient } from 'aws-amplify/data';
import { getCurrentUser } from 'aws-amplify/auth';
import { useIsGuest } from '../../lib/dataAccess';
import type { Schema } from '../../../amplify/data/resource';
import { fetchAllPages } from '../../lib/paginate';
import { Analytics } from '@/lib/analytics';
import { unwrap } from '@/lib/amplifyResult';
import { showChip } from '@/lib/chip';


const PAGE_SIZE = 20;

// ── Check if following a specific narrator ──────────────────────────────────
export function useIsFollowingNarrator(narratorId: string) {
  const guest = useIsGuest();
  return useQuery({
    queryKey: ['isFollowingNarrator', narratorId],
    queryFn: async () => {
      const client = generateClient<Schema>();
      const { userId } = await getCurrentUser();
      // (userId, narratorId) lookup on the index; sort-key condition must be a predicate object.
      const { data } = await (client.models.UserFollowedNarrator as any).listUserFollowedNarratorByUserIdAndNarratorId(
          { userId, narratorId: { eq: narratorId } },
          { limit: 10 }
      );
      return { isFollowing: !!data?.length, recordId: data?.[0]?.id ?? null, notify: data?.[0]?.notify !== false };
    },
    enabled: !!narratorId && !guest,
    staleTime: 1000 * 30,
  });
}

// ── Narrator following count (profile stat) ────────────────────────────────────────
// Reads the aggregate User.followedNarratorCount (kept by follow-count-aggregator) - one get,
// no matter how many narrators the user follows.
export function useFollowingNarratorCount() {
  const guest = useIsGuest();
  return useQuery({
    enabled: !guest,
    queryKey: ['followingNarratorCount'],
    queryFn: async () => {
      const client = generateClient<Schema>();
      const { userId } = await getCurrentUser();
      const { data } = await client.models.User.get({ id: userId });
      return (data as any)?.followedNarratorCount ?? 0;
    },
    staleTime: 0,
  });
}

// ── Follow a narrator ──────────────────────────────────────────────────────
export function useFollowNarrator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (narratorId: string) => {
      const client = generateClient<Schema>();
      const { userId } = await getCurrentUser();
      return unwrap(await client.models.UserFollowedNarrator.create({
        userId,
        narratorId,
        followedAt: new Date().toISOString(),
      }), 'Follow');
    },
    onMutate: async (narratorId: string) => {
      await queryClient.cancelQueries({ queryKey: ['isFollowingNarrator', narratorId] });
      const previous = queryClient.getQueryData<{ isFollowing: boolean; recordId: string | null }>(['isFollowingNarrator', narratorId]);

      queryClient.setQueryData(['isFollowingNarrator', narratorId], {
        isFollowing: true,
        recordId: previous?.recordId ?? null,
      });

      return { previous };
    },
    onError: (_err, narratorId, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['isFollowingNarrator', narratorId], context.previous);
      }
      showChip("Couldn't follow narrator. Please try again.", 'error');
    },
    onSuccess: (_, narratorId) => {
      Analytics.narratorFollowed(narratorId);
      const cached = queryClient.getQueryData<{ name?: string | null }>(['narrator', narratorId]);
      showChip(cached?.name ? `Now following ${cached.name}` : 'Narrator followed');
    },
    onSettled: (_data, _err, narratorId) => {
      queryClient.invalidateQueries({ queryKey: ['isFollowingNarrator', narratorId] });
      queryClient.invalidateQueries({ queryKey: ['followingNarratorCount'] });
      queryClient.invalidateQueries({ queryKey: ['followedNarrators'] });
    },
  });
}

// ── Unfollow a narrator ────────────────────────────────────────────────────
export function useUnfollowNarrator() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordId }: { recordId: string; narratorId: string }) => {
      const client = generateClient<Schema>();
      return unwrap(await client.models.UserFollowedNarrator.delete({ id: recordId }), 'Unfollow');
    },
    onMutate: async ({ narratorId }: { recordId: string; narratorId: string }) => {
      await queryClient.cancelQueries({ queryKey: ['isFollowingNarrator', narratorId] });
      const previous = queryClient.getQueryData(['isFollowingNarrator', narratorId]);

      queryClient.setQueryData(['isFollowingNarrator', narratorId], {
        isFollowing: false,
        recordId: null,
      });

      return { previous };
    },
    onError: (_err, { narratorId }, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['isFollowingNarrator', narratorId], context.previous);
      }
      showChip("Couldn't unfollow narrator. Please try again.", 'error');
    },
    onSuccess: (_, { narratorId }) => {
      Analytics.narratorUnfollowed(narratorId);
      showChip('Narrator unfollowed');
    },
    onSettled: (_data, _err, { narratorId }) => {
      queryClient.invalidateQueries({ queryKey: ['isFollowingNarrator', narratorId] });
      queryClient.invalidateQueries({ queryKey: ['followingNarratorCount'] });
      queryClient.invalidateQueries({ queryKey: ['followedNarrators'] });
    },
  });
}

// ── Paginated list of followed narrators (most recent first) ────────────────
export function useFollowedNarrators() {
  const queryClient = useQueryClient();
  return useInfiniteQuery({
    queryKey: ['followedNarrators'],
    queryFn: async ({ pageParam }: { pageParam: string | undefined }) => {
      const client = generateClient<Schema>();
      const { userId } = await getCurrentUser();

      const { data, nextToken } = await (
        client.models.UserFollowedNarrator as any
      ).listUserFollowedNarratorByUserIdAndFollowedAt(
        { userId },
        {
          sortDirection: 'DESC',
          limit: PAGE_SIZE,
          nextToken: pageParam,
        }
      );

      if (!data?.length) return { items: [], nextToken: null };
      // Seed the per-narrator follow state so switches and buttons on this list need no extra request.
      data.forEach((r: any) => queryClient.setQueryData(['isFollowingNarrator', r.narratorId], { isFollowing: true, recordId: r.id, notify: r.notify !== false }));

      const narratorResults = await Promise.all(
        data.map((r: any) => client.models.Narrator.get({ id: r.narratorId }))
      );

      return {
        items: data.map((record: any, i: number) => ({
          followRecord: record,
          narrator: narratorResults[i]?.data ?? null,
        })).filter((item: any) => item.narrator !== null),
        nextToken: nextToken ?? null,
      };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextToken ?? undefined,
    staleTime: 1000 * 60,
  });
}

// ── Turn new-story notifications on or off for one followed narrator ─────────
// Cache-only update (the list and the switch read ['isFollowingNarrator', narratorId]), like the genre switches.
export function useSetNarratorNotify() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ recordId, notify }: { recordId: string; narratorId: string; notify: boolean }) => {
      const client = generateClient<Schema>();
      return unwrap(await (client.models.UserFollowedNarrator as any).update({ id: recordId, notify }), 'Narrator notifications');
    },
    onMutate: async ({ narratorId, notify }) => {
      await queryClient.cancelQueries({ queryKey: ['isFollowingNarrator', narratorId] });
      const previous = queryClient.getQueryData<any>(['isFollowingNarrator', narratorId]);
      if (previous) queryClient.setQueryData(['isFollowingNarrator', narratorId], { ...previous, notify });
      return { previous };
    },
    onError: (_err, { narratorId }, context) => {
      if (context?.previous) queryClient.setQueryData(['isFollowingNarrator', narratorId], context.previous);
      showChip("Couldn't change notifications. Please try again.", 'error');
    },
  });
}
