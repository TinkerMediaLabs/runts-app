import React, { useState, useMemo } from 'react';
import { SkeletonAuthorPage } from '../../components/common/Skeleton';
import EmptyState from '../../components/common/EmptyState';
import { View, TouchableOpacity, FlatList, StyleSheet, Dimensions, ActivityIndicator } from 'react-native';
import { Text } from '@/components/common/AppText';

import { useRoute, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';

import Animated, {
    useSharedValue,
    useAnimatedScrollHandler,
    useAnimatedStyle,
    interpolate,
    interpolateColor,
    Extrapolation,
} from 'react-native-reanimated';


import StoryTile   from '../../components/story/StoryTile';
import AuthorLinks from '../../components/author/AuthorLinks';

import { useAuthor } from '../../hooks/queries/useAuthors';
import { useNarrator } from '../../hooks/queries/useNarrators';
import { useNarratorImage } from '../../hooks/queries/useNarratorImage';
import { useAuthorNames } from '../../hooks/queries/useAuthorNames';
import { useStoriesByNarratorPaginated } from '../../hooks/queries/useNarratorStories';
import { useIsFollowingNarrator, useFollowNarrator, useUnfollowNarrator } from '../../hooks/queries/useNarratorFollowing';
import { shareProfile } from '@/lib/shareStory';
import { useStoriesByAuthorPaginated } from '../../hooks/queries/useStories';
import { useTagNames } from '../../hooks/queries/useTagNames';
import { useStoryImage } from '../../hooks/queries/useStoryImage';
import { useAuthorImage } from '../../hooks/queries/useAuthorImage';

import {
  useIsFollowing,
  useFollowAuthor,
  useUnfollowAuthor,
} from '../../hooks/queries/useAuthorFollowing';

import { useApp } from '@/context/AppContext';

import { CachedImage } from '../../components/common/CachedImage';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import { useIsGuest } from '../../lib/dataAccess';
import { askForAccount } from '../../lib/requireAccount';
import Icon from '@/components/common/Icon';
const { width } = Dimensions.get('window');
const AVATAR_SIZE   = 100;
// The page content scrolls up under the sticky bar from the first pixel of scrolling, so the bar's background has to be
// in place almost straight away; otherwise the buttons sit over the avatar and name with nothing behind them.
const BAR_FADE_START = 10;
const BAR_FADE_END   = 70;
// The author's name in the bar appears as the name in the page scrolls out from under it.
const TITLE_FADE_START = 110;
const TITLE_FADE_END   = 170;
const AnimatedFlatList = Animated.createAnimatedComponent(FlatList);

// ---------------------------------------------------------------------------
// Stat pill
// ---------------------------------------------------------------------------

const StatPill = ({ icon, label }: { icon: any; label: string }) => (
    <View style={styles.statPill}>
        <Icon name={icon} size={iconSize.xs} color={colors.textSecondary} />
        <Text style={styles.statText}>{label}</Text>
    </View>
);

// ---------------------------------------------------------------------------
// Story tile wrapper — resolves S3 image per tile
// ---------------------------------------------------------------------------

const AuthorStoryTile = ({ item, tagMap, authorName }: { item: any; tagMap: Record<string, string>; authorName: string }) => {
    const { data: resolvedImageUri } = useStoryImage(
        item?.imageUri?.startsWith('stories/') ? item.imageUri : null
    );
    const displayImageUri = resolvedImageUri ?? item?.imageUri ?? '';

    return (
        <StoryTile
            title={item.title}
            imageUri={displayImageUri}
            primaryTag={tagMap[item.primaryTagId] ?? ''}
            secondaryTag={tagMap[item.secondaryTagId ?? ''] ?? ''}
            audioUri={item.audioUri}
            summary={item.summary}
            description={item.description}
            author={authorName}
            duration={item.duration}
            id={item.id}
            numListens={item.numListens}
            licenseType={item.licenseType}
            universeId={item.universeId}
            sequenceNumber={item.sequenceNumber}
        />
    );
};

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

const CreatorProfile = () => {

    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const route = useRoute();
    // One screen for both: the narrator route passes kind: 'narrator'. Every query below is switched on only for its own
    // kind (an empty id leaves a query idle), so an author page behaves exactly as before.
    const { id, kind: kindParam }: any = route.params;
    const isNarrator = kindParam === 'narrator';
    const kind: 'author' | 'narrator' = isNarrator ? 'narrator' : 'author';
    const authorKey = isNarrator ? '' : id;
    const narratorKey = isNarrator ? id : '';

    const { eroticEnabled } = useApp();

    const { data: authorFollowData } = useIsFollowing(authorKey);
    const { data: narratorFollowData } = useIsFollowingNarrator(narratorKey);
    const followData = isNarrator ? narratorFollowData : authorFollowData;
    const isFollowing = followData?.isFollowing ?? false;
    const followRecordId = followData?.recordId ?? null;

    const { mutate: followAuthor }     = useFollowAuthor();
    const { mutate: unfollowAuthor }   = useUnfollowAuthor();
    const { mutate: followNarrator }   = useFollowNarrator();
    const { mutate: unfollowNarrator } = useUnfollowNarrator();

    const guest = useIsGuest();
    const handleToggleFollow = () => {
    if (guest) {
        askForAccount(isNarrator ? 'follow narrators' : 'follow authors', isNarrator ? { kind: 'followNarrator', id } : { kind: 'follow', id });
        return;
    }
    if (isFollowing && followRecordId) {
        if (isNarrator) unfollowNarrator({ recordId: followRecordId, narratorId: id });
        else unfollowAuthor({ recordId: followRecordId, authorId: id });
    } else {
        if (isNarrator) followNarrator(id);
        else followAuthor(id);
    }
    };

    // ── Real data ─────────────────────────────────────────────────────────────
    const { data: authorRow, isLoading: authorLoading } = useAuthor(authorKey);
    const { data: narratorRow, isLoading: narratorLoading } = useNarrator(narratorKey);
    const author: any = isNarrator ? narratorRow : authorRow;   // whoever this page is about (name, bio, picture, links)
    const { data: authorPicUrl } = useAuthorImage(isNarrator ? null : author?.profilePicUri);
    const { data: narratorPicUrl } = useNarratorImage(isNarrator ? author?.profilePicUri : null);
    const authorImageUrl = isNarrator ? narratorPicUrl : authorPicUrl;
    const authorStoriesQ = useStoriesByAuthorPaginated(authorKey, 30);
    const narratorStoriesQ = useStoriesByNarratorPaginated(narratorKey, 30);
    const {
        data: storyPages,
        isLoading: storiesLoading,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
    } = (isNarrator ? narratorStoriesQ : authorStoriesQ) as typeof authorStoriesQ;
    const allStories = useMemo(() => storyPages?.pages.flatMap(p => p.items) ?? [], [storyPages]);

    // This person's live stories (a narrator's list is already their own stories)
    const authorStories = useMemo(() => {
        if (!allStories) return [];
        return allStories.filter((s: any) =>
            (isNarrator || s.authorId === id) &&
            s.live === 'true' &&
            (eroticEnabled || s.isErotic !== 'true')
        );
    }, [allStories, id, isNarrator, eroticEnabled]);

    // A narrator's stories have different authors: name each one on its tile.
    const { data: authorNameMap = {} } = useAuthorNames(isNarrator ? authorStories.map((s: any) => s.authorId) : []);

    const { data: tagMap = {} } = useTagNames(
        authorStories.flatMap((s: any) => [s.primaryTagId, s.secondaryTagId])
    );

    const isLoading = authorLoading || narratorLoading || storiesLoading;

    // ── Scroll animation ──────────────────────────────────────────────────────
    const scrollY = useSharedValue(0);

    const scrollHandler = useAnimatedScrollHandler({
        onScroll: (e) => { scrollY.value = e.contentOffset.y; },
    });

    const topBarStyle = useAnimatedStyle(() => ({
        backgroundColor: interpolateColor(
            scrollY.value,
            [BAR_FADE_START, BAR_FADE_END],
            ['transparent', '#111']
        ),
        borderBottomWidth: interpolate(
            scrollY.value,
            [BAR_FADE_START + 20, BAR_FADE_END],
            [0, StyleSheet.hairlineWidth],
            Extrapolation.CLAMP
        ),
    }));

    const titleStyle = useAnimatedStyle(() => ({
        opacity: interpolate(
            scrollY.value,
            [TITLE_FADE_START, TITLE_FADE_END],
            [0, 1],
            Extrapolation.CLAMP
        ),
    }));

    // ── Loading ───────────────────────────────────────────────────────────────
    if (isLoading) {
        return (
            <View style={styles.root}>
                <SkeletonAuthorPage />
            </View>
        );
    }

    // ── Render ────────────────────────────────────────────────────────────────
    const renderItem = ({ item }: any) => (
        <AuthorStoryTile item={item} tagMap={tagMap} authorName={isNarrator ? (authorNameMap[item.authorId] ?? '') : (author?.name ?? '')} />
    );

    return (
        <View style={styles.root}>

            {/* ── Sticky top bar ── */}
            <Animated.View style={[
                styles.topBar,
                { paddingTop: insets.top + 10 },
                topBarStyle,
            ]}>
                <TouchableOpacity hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }} onPress={() => navigation.goBack()} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close">
                    <Icon name="close" size={iconSize.md} color={colors.textPrimary} />
                </TouchableOpacity>

                <Animated.Text numberOfLines={1} style={[styles.topBarTitle, titleStyle]}>
                    {author?.name ?? ''}
                </Animated.Text>

               <TouchableOpacity
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    onPress={() => shareProfile(kind, id, author?.name)}
                    style={styles.shareBtn}
                    accessibilityRole="button"
                    accessibilityLabel={`Share ${author?.name ?? kind}`}
                >
                    <Icon name="share" size={iconSize.md} color={colors.textPrimary} />
                </TouchableOpacity>

               <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={handleToggleFollow}
                    // disabled={following || unfollowing || followLoading}
                    style={[styles.followBtn, isFollowing && styles.followBtnActive]}
                    accessibilityRole="button"
                    accessibilityLabel={isFollowing ? `Following ${author?.name ?? kind}` : `Follow ${author?.name ?? kind}`}
                    accessibilityHint={isFollowing ? 'Double tap to unfollow' : undefined}
                    accessibilityState={{ selected: !!isFollowing }}
                    >
                    <Text style={[styles.followBtnText, isFollowing && styles.followBtnTextActive]}>
                        {isFollowing ? 'Following' : 'Follow'}
                    </Text>
                </TouchableOpacity>
            </Animated.View>

            {/* ── Main list ── */}
            <AnimatedFlatList
                data={authorStories}
                renderItem={renderItem}
                onEndReached={() => { if (hasNextPage && !isFetchingNextPage) fetchNextPage(); }}
                onEndReachedThreshold={0.5}
                keyExtractor={(item: any) => item.id}
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
                ListEmptyComponent={
                    <EmptyState
                        icon={<Icon name="book-open" size={40} color={colors.textSecondary} />}
                        title="No stories yet"
                        body={isNarrator ? 'Check back soon for new stories from this narrator.' : 'Check back soon for new stories from this author.'}
                    />
                }

                ListHeaderComponent={
                    <View style={[styles.header, { paddingTop: insets.top + 60 }]}>

                       <LinearGradient
                            colors={['#000', '#000', '#000']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 0, y: 1 }}
                            style={StyleSheet.absoluteFill}
                            pointerEvents="none"
                        />

                        {/* Avatar */}
                        {/* Avatar — hidden entirely if the author has no image */}
                        {authorImageUrl ? (
                            <View style={styles.avatarWrapper}>
                                <CachedImage source={{ uri: authorImageUrl }} style={styles.avatar} />
                                <View style={styles.avatarRing} />
                            </View>
                        ) : null}

                        {/* Role chip: AUTHOR or NARRATOR */}
                        <View style={styles.roleChip} accessibilityLabel={isNarrator ? 'Narrator' : 'Author'}>
                            <Text style={styles.roleChipText}>{isNarrator ? 'NARRATOR' : 'AUTHOR'}</Text>
                        </View>

                        {/* Name */}
                        <Text style={styles.name}>{author?.name ?? ''}</Text>

                        {/* Stats */}
                        <View style={styles.statsRow}>
                            <StatPill icon="book-open" label={`${authorStories.length}${hasNextPage ? '+' : ''} ${authorStories.length === 1 ? 'Story' : 'Stories'}`} />
                        </View>

                        {/* Follow button */}
                        {/* <TouchableOpacity
                            activeOpacity={0.8}
                            onPress={handleToggleFollow}
                            disabled={following || unfollowing || followLoading}
                            style={[styles.followBtn, isFollowing && styles.followBtnActive]}
                            >
                            <Text style={[styles.followBtnText, isFollowing && styles.followBtnTextActive]}>
                                {isFollowing ? 'Following' : 'Follow'}
                            </Text>
                        </TouchableOpacity> */}

                        {/* Bio */}
                        {author?.bio ? (
                            <Text style={styles.bio}>{author.bio}</Text>
                        ) : null}

                        {/* Website and social links: round line-icon buttons (each only when set) */}
                        <AuthorLinks
                            who={isNarrator ? 'Narrator' : 'Author'}
                            website={author?.website} email={author?.email} facebook={author?.facebook}
                            instagram={author?.instagram} twitter={author?.twitter} youTube={author?.youtube}
                            tikTok={author?.tiktok} reddit={author?.reddit} deviantArt={author?.deviantArt}
                            filmFreeway={author?.filmFreeway}
                        />

                        {/* Stories heading with the count and a cyan accent rule */}
                        <View style={styles.storiesHead}>
                            <View style={styles.storiesTitleRow}>
                                <Text style={styles.storiesTitle}>Stories</Text>
                                <Text style={styles.storiesCount}>({authorStories.length}{hasNextPage ? '+' : ''})</Text>
                            </View>
                            <LinearGradient
                                colors={[colors.accent, 'rgba(0,255,255,0.15)', 'rgba(0,255,255,0.04)']}
                                locations={[0, 0.25, 1]}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={styles.storiesRule}
                            />
                        </View>

                    </View>
                }

                ListFooterComponent={<View style={{ height: 80 }} />}
            />

        </View>
    );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({

    root: {
        flex: 1,
        backgroundColor: colors.surface0,
    },

    topBar: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 100,
        flexDirection: 'row',
        alignItems: 'center',
        paddingBottom: 12,
        paddingHorizontal: 20,
        borderBottomColor: colors.border,
    },
    closeBtn: {
        padding: 4,
        marginRight: 12,
    },
    topBarTitle: {
        flex: 1,
        fontSize: fontSizes.subtitle,
        fontWeight: '700',
        color: colors.textPrimary,
    },
    shareBtn: {
        padding: 4,
        marginRight: 12,
    },
    roleChip: {
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: radius.xl,
        paddingHorizontal: 10,
        paddingVertical: 3,
        marginBottom: 10,
    },
    roleChipText: {
        color: colors.textSecondary,
        fontSize: fontSizes.small,
        fontWeight: '700',
        letterSpacing: 1.2,
    },
    followBtn: {
        borderWidth: 1,
        borderColor: colors.accent,
        borderRadius: radius.xl,
        paddingHorizontal: 16,
        paddingVertical: 6,
    },
    followBtnActive: {
        backgroundColor: colors.accent,
        borderColor: colors.accent,
    },
    followBtnText: {
        color: colors.accent,
        fontWeight: '700',
        fontSize: fontSizes.small,
    },
    followBtnTextActive: {
        color: colors.textOnAccent,
    },

    header: {
        alignItems: 'center',
        paddingHorizontal: 24,
        paddingBottom: 32,
        overflow: 'hidden',
    },

    avatarWrapper: {
        position: 'relative',
        marginBottom: 16,
        marginTop: 16,
    },
    avatar: {
        width: AVATAR_SIZE,
        height: AVATAR_SIZE,
        borderRadius: AVATAR_SIZE / 2,
        backgroundColor: colors.surface3,
    },
    avatarRing: {
        position: 'absolute',
        top: -3,
        left: -3,
        width: AVATAR_SIZE + 6,
        height: AVATAR_SIZE + 6,
        borderRadius: (AVATAR_SIZE + 6) / 2,
        borderWidth: 1.5,
        borderColor: 'rgba(0,255,255,0.3)',
    },

    name: {
        fontSize: fontSizes.headline,
        fontWeight: '800',
        color: colors.textPrimary,
        marginBottom: 12,
        letterSpacing: 0.2,
    },

    statsRow: {
        flexDirection: 'row',
        gap: 10,
        marginBottom: 20,
    },
    statPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: colors.fillFaint,
        borderRadius: radius.xl,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: colors.fill,
    },
    statText: {
        fontSize: fontSizes.small,
        color: colors.textStrong,
    },

    followBtnLarge: {
        borderWidth: 1,
        borderColor: colors.accent,
        borderRadius: radius.xl,
        paddingHorizontal: 36,
        paddingVertical: 10,
        marginBottom: 24,
    },
    followBtnLargeActive: {
        backgroundColor: 'rgba(0,255,255,0.12)',
    },
    followBtnLargeText: {
        color: colors.accent,
        fontWeight: '700',
        fontSize: fontSizes.body,
    },
    followBtnLargeTextActive: {
        color: colors.accent,
    },

    bio: {
        width: '100%',
        color: colors.textStrong,
        fontSize: fontSizes.body,
        lineHeight: 24,
        textAlign: 'left',
        marginBottom: 22,
    },

    storiesHead: {
        width: '100%',
        marginTop: 4,
    },
    storiesTitleRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 8,
        marginBottom: 8,
    },
    storiesTitle: {
        fontSize: fontSizes.title,
        fontWeight: '700',
        color: colors.textPrimary,
    },
    storiesCount: {
        fontSize: fontSizes.subtitle,
        fontWeight: '500',
        color: colors.accentSoft,
    },
    storiesRule: {
        width: '100%',
        height: 2,
        borderRadius: 1,
    },
});

export default CreatorProfile;