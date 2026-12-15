import React from 'react';
import { View, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Text } from '@/components/common/AppText';

import { useNavigation } from '@react-navigation/native';
import { useAuthorImage } from '../../hooks/queries/useAuthorImage';
import { useNarratorImage } from '../../hooks/queries/useNarratorImage';

import { useUnfollowAuthor } from '../../hooks/queries/useAuthorFollowing';
import { useUnfollowNarrator } from '../../hooks/queries/useNarratorFollowing';

import { CachedImage } from '../common/CachedImage';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import Icon from '@/components/common/Icon';
interface AuthorTileProps {
  author: any;
  followRecordId: string;
  tagMap: Record<string, string>;
  storyCount?: number;
  totalListens?: number;
  kind?: 'author' | 'narrator';   // the same row shows a followed narrator (no story counts)
}
export default function AuthorTile({
  author,
  followRecordId,
  tagMap,
  storyCount = 0,
  totalListens = 0,
  kind = 'author',
}: AuthorTileProps) {

 const navigation = useNavigation<any>();
  const isNarrator = kind === 'narrator';
  const { mutate: unfollowAuthor, isPending: unfollowingAuthor } = useUnfollowAuthor();
  const { mutate: unfollowNarrator, isPending: unfollowingNarrator } = useUnfollowNarrator();
  const isPending = isNarrator ? unfollowingNarrator : unfollowingAuthor;
  const { data: authorPicUrl } = useAuthorImage(isNarrator ? null : author?.profilePicUri);
  const { data: narratorPicUrl } = useNarratorImage(isNarrator ? author?.profilePicUri : null);
  const authorImageUrl = isNarrator ? narratorPicUrl : authorPicUrl;

  const primaryGenreNames = (author?.primaryGenres ?? [])
    .map((tagId: string) => tagMap[tagId])
    .filter(Boolean);

  const handleUnfollow = () => {
    if (isNarrator) unfollowNarrator({ recordId: followRecordId, narratorId: author.id });
    else unfollowAuthor({ recordId: followRecordId, authorId: author.id });
  };

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => navigation.navigate(isNarrator ? 'NarratorDetails' : 'AuthorDetails', { id: author.id })}
      style={styles.tile}
      accessibilityRole="button"
      accessibilityLabel={isNarrator ? `${author?.name ?? 'Narrator'}, following` : `${author?.name ?? 'Author'}, following, ${storyCount} ${storyCount === 1 ? 'story' : 'stories'}`}
      accessibilityHint={isNarrator ? 'Opens the narrator page' : 'Opens the author page'}
      accessibilityActions={[{ name: 'unfollow', label: 'Unfollow' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'unfollow' && !isPending) handleUnfollow();
      }}
    >
      {/* Avatar */}
     <CachedImage
        source={
            authorImageUrl
                ? { uri: authorImageUrl }
                : require('../../../assets/images/blankprofile.png')
        }
        style={styles.avatar}
    />

      {/* Content */}
      <View style={styles.content}>
        <View style={styles.topRow}>
          <Text style={styles.name} numberOfLines={1}>{author?.name ?? ''}</Text>
          <TouchableOpacity
            onPress={handleUnfollow}
            disabled={isPending}
            activeOpacity={0.7}
            style={styles.unfollowBtn}
            accessibilityRole="button"
            accessibilityLabel={`Unfollow ${author?.name ?? kind}`}
          >
            {isPending ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Text style={styles.unfollowText}>Following</Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Primary genres */}
        {primaryGenreNames.length > 0 && (
          <View style={styles.genreRow}>
            {primaryGenreNames.slice(0, 3).map((name: string) => (
              <View key={name} style={styles.genreChip}>
                <Text style={styles.genreChipText}>{name}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Bio */}
        {author?.bio ? (
          <Text style={styles.bio} numberOfLines={2}>{author.bio}</Text>
        ) : null}

        {/* Stats (authors only: a narrator's story count is not loaded for this list) */}
        {!isNarrator && <View style={styles.statsRow}>
          <Icon name="book-open" size={10} color={colors.textTertiary} />
          <Text style={styles.statText}>{storyCount} {storyCount === 1 ? 'story' : 'stories'}</Text>
          <Text style={styles.statDot}>·</Text>
          <Icon name="headphones" size={10} color={colors.textTertiary} />
          <Text style={styles.statText}>{totalListens.toLocaleString()} listens</Text>
        </View>}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  tile: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: 14,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: radius.pill,
    backgroundColor: colors.surface3,
    borderWidth: 1,
    borderColor: 'rgba(0,255,255,0.15)',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    gap: 5,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  name: {
    fontSize: fontSizes.body,
    fontWeight: '700',
    color: colors.textPrimary,
    flex: 1,
  },
  unfollowBtn: {
    borderWidth: 1,
    borderColor: 'rgba(0,255,255,0.4)',
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    paddingVertical: 4,
    minWidth: 80,
    alignItems: 'center',
  },
  unfollowText: {
    fontSize: fontSizes.caption,
    fontWeight: '600',
    color: colors.accent,
  },
  genreRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  genreChip: {
    backgroundColor: 'rgba(0,255,255,0.08)',
    borderRadius: radius.md,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: 0.5,
    borderColor: 'rgba(0,255,255,0.2)',
  },
  genreChipText: {
    fontSize: fontSizes.caption,
    color: 'rgba(0,255,255,0.8)',
    fontWeight: '500',
  },
  bio: {
    fontSize: fontSizes.small,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statText: {
    fontSize: fontSizes.caption,
    color: colors.textSecondary,
  },
  statDot: {
    color: colors.textSecondary,
    fontSize: fontSizes.caption,
  },
});