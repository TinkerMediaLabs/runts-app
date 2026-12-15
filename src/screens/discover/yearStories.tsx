import React, { useMemo } from 'react';
import { View, FlatList, ActivityIndicator, StyleSheet } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Screen from '@/components/common/Screen';
import ScreenHeader from '@/components/common/ScreenHeader';
import EmptyState from '../../components/common/EmptyState';
import Icon from '@/components/common/Icon';
import { SkeletonRows } from '../../components/common/Skeleton';
import StoryTile from '../../components/story/StoryTile';
import { useStoriesByYear } from '../../hooks/queries/useStories';
import { useAuthorNames } from '../../hooks/queries/useAuthorNames';
import { useTagNames } from '../../hooks/queries/useTagNames';
import { useStoryImage } from '../../hooks/queries/useStoryImage';
import { spacing } from '@/theme/spacing';
import { colors } from '@/theme/colors';

// One row: the tile with its cover resolved on its own, so a slow image never blocks the list.
const YearStoryItem = React.memo(({ item, authorMap, tagMap }: {
  item: any; authorMap: Record<string, string>; tagMap: Record<string, string>;
}) => {
  const { data: resolved } = useStoryImage(item?.imageUri?.startsWith('stories/') ? item.imageUri : null);
  return (
    <View style={{ marginBottom: spacing.margin }}>
      <StoryTile
        id={item.id}
        title={item.title}
        imageUri={resolved ?? item?.imageUri ?? ''}
        primaryTag={tagMap[item.primaryTagId ?? ''] ?? ''}
        secondaryTag={tagMap[item.secondaryTagId ?? ''] ?? ''}
        audioUri={item.audioUri ?? ''}
        summary={item.summary ?? ''}
        description={item.description ?? ''}
        author={authorMap[item.authorId ?? ''] ?? ''}
        duration={item.duration ?? 0}
        numListens={item.numListens ?? 0}
        licenseType={item.licenseType}
        universeId={item.universeId}
        sequenceNumber={item.sequenceNumber}
      />
    </View>
  );
});

// Every live story published in one year, newest first, loading more as you scroll. Opened only from the year chip
// on a story's details. Params: { year: number, erotic?: boolean } (an erotic story's chip lists erotic stories).
const YearStoriesScreen = () => {
  const { params } = useRoute<any>();
  const insets = useSafeAreaInsets();
  const year = Number(params?.year);
  const liveYear = Number.isInteger(year) && year > 0 ? `${year}${params?.erotic ? 'E' : ''}` : '';
  const q = useStoriesByYear(liveYear);

  const stories = useMemo(() => (q.data?.pages ?? []).flatMap(p => p.items), [q.data]);
  const tagIds = useMemo(() => stories.flatMap((s: any) => [s.primaryTagId, s.secondaryTagId]), [stories]);
  const { data: tagMap = {} } = useTagNames(tagIds);
  const { data: authorMap = {} } = useAuthorNames(stories.map((s: any) => s.authorId));

  return (
    <Screen gradient>
      <ScreenHeader title={`Published in ${year || ''}`.trim()} />
      {q.isLoading ? (
        <SkeletonRows count={4} />
      ) : q.isError ? (
        <EmptyState
          icon={<Icon name="info-circle" size={40} color={colors.textSecondary} />}
          title="Could not load these stories"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => q.refetch()}
        />
      ) : (
        <FlatList
          data={stories}
          keyExtractor={(s: any) => s.id}
          renderItem={({ item }) => <YearStoryItem item={item} authorMap={authorMap as any} tagMap={tagMap as any} />}
          ListEmptyComponent={
            <EmptyState
              icon={<Icon name="calendar" size={40} color={colors.textSecondary} />}
              title="No stories from this year yet"
              body="Check back soon."
            />
          }
          ListFooterComponent={q.isFetchingNextPage ? <View style={styles.footer}><ActivityIndicator color={colors.accent} /></View> : <View style={{ height: 24 }} />}
          onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage) q.fetchNextPage(); }}
          onEndReachedThreshold={0.5}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 0, paddingBottom: insets.bottom + 200 }}
        />
      )}
    </Screen>
  );
};

const styles = StyleSheet.create({
  footer: { paddingVertical: 24 },
});

export default YearStoriesScreen;
