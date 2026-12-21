import React, { useMemo, useState } from 'react';
import { View, FlatList, ActivityIndicator, StyleSheet, TouchableOpacity } from 'react-native';
import { Text } from '@/components/common/AppText';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MenuHeader from '../../components/common/MenuHeader';
import Screen from '../../components/common/Screen';
import AuthorTile from '../../components/story/AuthorTile';
import { useFollowedAuthors } from '../../hooks/queries/useAuthorFollowing';
import { useFollowedNarrators } from '../../hooks/queries/useNarratorFollowing';

import { useStories } from '../../hooks/queries/useStories';
import { useTagNames } from '@/hooks/queries/useTagNames';
import { colors } from '@/theme/colors';
import { fontSizes, radius } from '@/theme/tokens';
import Icon from '@/components/common/Icon';

function AuthorsTab() {
  const insets = useSafeAreaInsets();

    const { data: allStories } = useStories();

    const storyStatsByAuthor = useMemo(() => {
    if (!allStories) return {};
    return allStories.reduce((acc: Record<string, { count: number; listens: number }>, story) => {
        if (!story.authorId) return acc;
        if (!acc[story.authorId]) acc[story.authorId] = { count: 0, listens: 0 };
        acc[story.authorId].count += 1;
        acc[story.authorId].listens += story.numListens ?? 0;
        return acc;
    }, {});
    }, [allStories]);

  const {
    data,
    isLoading,
    isFetchingNextPage,
    fetchNextPage,
    hasNextPage,
  } = useFollowedAuthors();

  const allAuthorTagIds = useMemo(() => {
    const items = data?.pages.flatMap(p => p.items) ?? [];
    return items.flatMap((item: any) => item.author?.primaryGenres ?? []);
}, [data]);

const { data: tagMap = {} } = useTagNames(allAuthorTagIds);

  const items = data?.pages.flatMap(p => p.items) ?? [];

  const renderItem = ({ item }: any) => {
  const stats = storyStatsByAuthor[item.author?.id] ?? { count: 0, listens: 0 };
  return (
    <AuthorTile
      author={item.author}
      followRecordId={item.followRecord.id}
      tagMap={tagMap}
      storyCount={stats.count}
      totalListens={stats.listens}
    />
  );
};

  return (
    <>
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <FlatList
          data={items}
          renderItem={renderItem}
          keyExtractor={item => item.followRecord.id}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) fetchNextPage();
          }}
          onEndReachedThreshold={0.4}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
          ListFooterComponent={
            isFetchingNextPage ? (
              <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Icon name="user-friends" size={36} color={colors.textSecondary} />
              <Text style={styles.emptyTitle}>Not following anyone yet</Text>
              <Text style={styles.emptySub}>
                Follow authors from their profile page to see them here.
              </Text>
            </View>
          }
        />
      )}
    </>
  );
}

// Followed narrators, newest first. Same row as authors (AuthorTile with kind="narrator"), without story counts.
function NarratorsTab() {
  const insets = useSafeAreaInsets();
  const { data, isLoading, isFetchingNextPage, fetchNextPage, hasNextPage } = useFollowedNarrators();
  const items = data?.pages.flatMap((p: any) => p.items) ?? [];

  return isLoading ? (
    <View style={styles.center}>
      <ActivityIndicator color={colors.accent} />
    </View>
  ) : (
    <FlatList
      data={items}
      renderItem={({ item }: any) => (
        <AuthorTile author={item.narrator} followRecordId={item.followRecord.id} tagMap={{}} kind="narrator" />
      )}
      keyExtractor={(item: any) => item.followRecord.id}
      onEndReached={() => { if (hasNextPage && !isFetchingNextPage) fetchNextPage(); }}
      onEndReachedThreshold={0.4}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
      ListFooterComponent={isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} /> : undefined}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Icon name="microphone" size={36} color={colors.textSecondary} />
          <Text style={styles.emptyTitle}>Not following any narrators yet</Text>
          <Text style={styles.emptySub}>Follow narrators from their profile page to see them here.</Text>
        </View>
      }
    />
  );
}

export default function AuthorFollowingScreen({ navigation }: any) {
  const [tab, setTab] = useState<'authors' | 'narrators'>('authors');
  return (
    <Screen gradient>
      <MenuHeader title="Following" navigation={navigation} />
      <View style={styles.tabs} accessibilityRole="tablist">
        {(['authors', 'narrators'] as const).map(t => (
          <TouchableOpacity
            key={t}
            onPress={() => setTab(t)}
            style={[styles.tab, tab === t && styles.tabActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>{t === 'authors' ? 'Authors' : 'Narrators'}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {tab === 'authors' ? <AuthorsTab /> : <NarratorsTab />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  tab: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  tabActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  tabText: {
    color: colors.textSecondary,
    fontSize: fontSizes.small,
    fontWeight: '700',
  },
  tabTextActive: {
    color: colors.textOnAccent,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
    marginTop: 80,
    gap: 12,
  },
  emptyTitle: {
    fontSize: fontSizes.subtitle,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  emptySub: {
    fontSize: fontSizes.small,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
});