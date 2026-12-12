import React from 'react';
import { View, TouchableWithoutFeedback, Image, StyleSheet, useWindowDimensions } from 'react-native';
import { Text } from '@/components/common/AppText';
import { TouchableOpacity } from 'react-native-gesture-handler';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withTiming,
    interpolate,
    Easing,
} from 'react-native-reanimated';


import { useOpenStory } from '@/hooks/useStorySource';

import PlayButtonV2 from '../common/PlayButtonV2';
import PinButton from '../common/PinButton';
import { useTipTarget } from '../../tips/useTipTarget';
import DownloadBadge from '../common/DownloadBadge';
import { useStoryProgress } from '../../hooks/queries/useStoryProgressMap';
import { useUniverse } from '../../hooks/queries/useUniverse';
import { getDurationDisplay, getSpiceDisplay } from '../../lib/storyDisplay';


import { CachedImage } from '../common/CachedImage';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import { shareStory } from '@/lib/shareStory';
import PremiumBadge from '@/components/common/PremiumBadge';
import { useShowPremium } from '@/hooks/useShowPremium';
import Icon from '@/components/common/Icon';
import { TILE_BG, AUTHOR_COLOR } from '@/theme/tileColors';

// Story tile look test (Dec 8): a deep blue-slate tile at 50% opacity and a brighter off-white author line (was 55%
// white). Kept here while we try it on this tile only; promote to theme tokens if it stays.
// Animation config — quick and smooth
const TIMING = { duration: 220, easing: Easing.out(Easing.quad) };

const StoryTile = ({
    title,
    primaryTag,
    summary,
    imageUri,
    nsfw,
    audioUri,
    author,
    duration,
    id,
    licenseType,
    universeId,
    spiceRating,
    sequenceNumber,
    reorderEnabled = false,
    drag,
    isActive,
    isLocked = false, 
    isPremium = false,
    tipTarget,
}: any) => {

    const tileTipRef = useTipTarget(tipTarget);
    const showPremium = useShowPremium(id, isPremium);

    // Phones keep the 200 artwork. On a tablet that height would crop it into a thin wide strip, so it grows with the
    // width, up to 460.
    const { width: windowWidth } = useWindowDimensions();
    const expandedImageHeight = windowWidth >= 600 ? Math.min(Math.round((windowWidth - 40) * 0.6), 460) : 200;

    const openStory = useOpenStory();

    const progress = useStoryProgress(id);
    const durationDisplay = getDurationDisplay(
        duration ?? 0,
        progress?.status ?? 'none',
        progress?.progressSeconds ?? 0
    );

    const { data: universe } = useUniverse(universeId);

    // 0 = collapsed, 1 = expanded
    const progressAnim = useSharedValue(0);
    const expanded = useSharedValue(false);

    const [expandedHeight, setExpandedHeight] = React.useState(300);
    // The hidden details (cover, pin and play buttons) are built the first time the tile is opened, not for every tile in
    // a long list up front; that work, times dozens of tiles, was what made opening and closing feel slow.
    const [expandedOnce, setExpandedOnce] = React.useState(false);

    const toggle = () => {
        if (reorderEnabled) return;
        const next = !expanded.value;
        if (next) setExpandedOnce(true);
        expanded.value = next;
        progressAnim.value = withTiming(next ? 1 : 0, TIMING);
    };

    const handleShare = async () => {
        await shareStory(id, title);
    };

    // ── Animated styles ─────────────────────────────────────────────────────

    // Artwork shrinks to 0 width + fades as tile expands
    const artworkStyle = useAnimatedStyle(() => ({
        width:   interpolate(progressAnim.value, [0, 1], [60, 0]),
        opacity: interpolate(progressAnim.value, [0, 0.4], [1, 0]),
        marginRight: interpolate(progressAnim.value, [0, 1], [12, 0]),
    }));

    // Chevron rotates 180° on expand
    const chevronStyle = useAnimatedStyle(() => ({
        transform: [{ rotate: `${interpolate(progressAnim.value, [0, 1], [0, 180])}deg` }],
    }));

    // Expanded section clips in from height 0
    const expandedStyle = useAnimatedStyle(() => ({
        height:  interpolate(progressAnim.value, [0, 1], [0, expandedHeight]),
        opacity: interpolate(progressAnim.value, [0, 0.3], [0, 1]),
    }));

    // ── Render ───────────────────────────────────────────────────────────────
    return (
        <View style={[styles.wrapper, isActive && styles.wrapperActive]}>

            {/* Drag handle */}
            {reorderEnabled && (
                <TouchableOpacity hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                    onLongPress={drag}
                    activeOpacity={0.6}
                    style={styles.dragHandle}
                    accessibilityRole="button"
                    accessibilityLabel={`Reorder ${title}`}
                    accessibilityHint="Press and hold, then drag to move this story in your playlist"
                >
                    <Icon name="grip-lines" size={iconSize.sm} color={colors.textSecondary} />
                </TouchableOpacity>
            )}

            <View style={styles.card} ref={tileTipRef as any} collapsable={false}>

                    {/* ── Header row — tap here to expand/collapse ── */}
                    <TouchableOpacity
                        onPress={toggle}
                        activeOpacity={0.85}
                        style={styles.row}
                        accessibilityRole="button"
                        accessibilityLabel={[title, author ? `by ${author}` : null, durationDisplay].filter(Boolean).join(', ')}
                        accessibilityHint="Shows or hides the story details"
                    >

                        {/* Artwork — animates to 0 width on expand */}
                        <Animated.View style={[styles.artwork, artworkStyle, { overflow: 'hidden' }]}>
                            <CachedImage source={{ uri: imageUri }} style={StyleSheet.absoluteFill} />
                            {showPremium && <PremiumBadge compact />}
                        </Animated.View>

                        {/* Text block — flex:1 so it fills the space left by artwork */}
                        <View style={styles.textBlock}>
                            <Text style={styles.title} numberOfLines={2}>{title}</Text>

                            {/* Sequence number only. The universe name is shown in the expanded view, above the artwork. */}
                            {sequenceNumber ? (
                                <View style={styles.universeRow}>
                                    <Text style={styles.universeText}>Part {sequenceNumber}</Text>
                                </View>
                            ) : null}

                            <View style={styles.metaRow}>
                                <Icon name="book-open" weight="fill" size={iconSize.xs} color={AUTHOR_COLOR} />
                                <Text style={styles.author} numberOfLines={1}>{author}</Text>
                            </View>

                            <View style={styles.infoRow}>
                        {/* Duration — replaces numListens/headphones */}
                            {duration > 0 && (
                                <View style={[styles.metaRow, primaryTag ? { marginRight: 0 } : null]}>
                                    <Icon
                                        name={durationDisplay.icon}
                                        size={iconSize.xs}
                                        color={durationDisplay.color}
                                    />
                                    <Text style={[styles.durationText, { color: durationDisplay.color }]}>
                                        {durationDisplay.text}
                                    </Text>
                                </View>
                            )}
                            <DownloadBadge storyId={id} />
                            {/* Primary genre only, after a divider. The secondary genre is left out on purpose so this
                                row rarely wraps to a second line (the tile is designed for three lines). */}
                            {duration > 0 && primaryTag ? <Text style={styles.metaDivider}>|</Text> : null}
                            {primaryTag ? (
                                <View style={styles.tagRow}>
                                    <View style={styles.tagPill}>
                                        <Text style={styles.tagPillText} numberOfLines={1}>{primaryTag}</Text>
                                    </View>
                                </View>
                            ) : null}
                            </View>
                            
                        </View>

                        {/* Chevron */}
                        <Animated.View style={[styles.chevron, chevronStyle]}>
                            <Icon
                                name="chevron-down"
                                size={iconSize.xs}
                                color={colors.textSecondary}
                            />
                        </Animated.View>
                    </TouchableOpacity>

                    {/* ── Expanded section — clips in from height 0 ── */}
                    <Animated.View style={[styles.expandedClip, expandedStyle]}>
                        <View 
                            style={styles.expandedInner}
                            onLayout={e => { const h = e.nativeEvent.layout.height; if (h > 0) setExpandedHeight(h); }}
                        >
                            {expandedOnce ? (<>

                            {/* Universe name, directly above the artwork (expanded view only) */}
                            {universe?.name ? (
                                <Text style={styles.expandedUniverse} numberOfLines={1}>{universe.name} UNIVERSE</Text>
                            ) : null}

                            {/* Full artwork → story screen */}
                            <TouchableWithoutFeedback
                                onPress={() => openStory(id)}
                                accessibilityRole="button"
                                accessibilityLabel={`Open ${title}`}
                            >
                                <View>
                                    <CachedImage
                                        source={{ uri: imageUri }}
                                        style={[styles.expandedImage, { height: expandedImageHeight }]}
                                        resizeMode="cover"
                                    />
                                    {licenseType === 'runts_exclusive' && (
                                        <View style={styles.ogBadge} pointerEvents="none">
                                            <Image
                                                source={require('../../../assets/images/icon24w.png')}
                                                style={styles.ogBadgeIcon}
                                            />
                                        </View>
                                    )}
                                </View>
                            </TouchableWithoutFeedback>

                              {/* Spice rating */}
                            {getSpiceDisplay(spiceRating) ? (
                                <Text style={styles.spiceRating}>{getSpiceDisplay(spiceRating)}</Text>
                            ) : null}

                            {/* Summary */}
                            {summary ? (
                                <Text style={styles.summary} numberOfLines={3}>{summary}</Text>
                            ) : null}

                            {/* Actions */}
                            <View style={styles.actions}>
                                <View style={styles.actionsLeft}>
                                    <PinButton storyId={id} size={20} />

                                    <TouchableOpacity hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                                        onPress={handleShare}
                                        style={styles.actionBtn}
                                        activeOpacity={0.7}
                                        accessibilityRole="button"
                                        accessibilityLabel="Share story"
                                    >
                                        <Icon name="share" size={iconSize.md} color={colors.white70} />
                                    </TouchableOpacity>
                                </View>
                                    <PlayButtonV2
                                        duration={duration}
                                        id={id}
                                        author={author}
                                        imageUri={imageUri}
                                        audioUri={audioUri}
                                        isPremium={isPremium}
                                    />
                            </View>
                            </>) : null}

                        </View>
                    </Animated.View>

            </View>
        </View>
    );
};

const styles = StyleSheet.create({

    wrapper: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 12,
        marginVertical: 4,
    },
    wrapperActive: {
        opacity: 0.9,
    },
    dragHandle: {
        width: 32,
        paddingVertical: 20,
        justifyContent: 'center',
        alignItems: 'center',
    },

    card: {
        flex: 1,
        backgroundColor: TILE_BG,
        borderRadius: radius.lg,
        borderWidth: 0.5,
        borderColor: colors.border,
        overflow: 'hidden',
    },

    // Header row
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    artwork: {
        height: 60,
        borderRadius: radius.md,
        backgroundColor: colors.surface3,
        alignSelf: 'flex-start',
        // width is animated — don't set it here
    },
    textBlock: {
        flex: 1,
        minWidth: 0,   // lets long text wrap inside the tile instead of pushing the title off it
        gap: 4,
    },
    title: {
        fontSize: fontSizes.body,
        fontWeight: '600',
        color: colors.textPrimary,
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        marginRight: 10,
    },
    infoRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',   // duration, download state and genres drop to the next line rather than overflow
        alignItems: 'center',
        columnGap: 5,
        rowGap: 4,
    },
    author: {
        fontSize: fontSizes.caption,
        color: AUTHOR_COLOR,
        flex: 1,
    },
    metaDivider: {
        fontSize: fontSizes.caption,
        color: colors.textSecondary,
    },
    durationText: {
        fontSize: fontSizes.caption,
        fontWeight: '600',
    },
    chevron: {
        paddingLeft: 10,
    },

    tagRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        flexShrink: 1,
        maxWidth: '100%',
        gap: 6,
    },
    tagPill: {
        maxWidth: '100%',
        backgroundColor: colors.fillFaint,
        borderRadius: radius.md,
        paddingHorizontal: 8,
        paddingVertical: 3,
    },
    tagPillText: {
        fontSize: fontSizes.caption,
        fontWeight: '600',
        color: colors.textStrong,
        textTransform: 'capitalize',
    },

    // Expanded — overflow:hidden on the Animated.View clips the content
    expandedClip: {
        overflow: 'hidden',
    },
    expandedInner: {
       borderTopColor: colors.border,
        paddingTop: 6,
        paddingHorizontal: 12,
        paddingBottom: 16,
        gap: 10,
    },
    expandedImage: {
        width: '100%',
        height: 200,
        borderRadius: radius.md,
    },
    ogBadge: {
        position: 'absolute',
        top: 8,
        right: 8,
        backgroundColor: 'rgba(0,0,0,0.6)',
        borderRadius: radius.xl,
        padding: 6,
        borderWidth: 1,
        borderColor: 'rgba(0,255,255,0.4)',
    },
    ogBadgeIcon: {
        width: 16,
        height: 16,
    },
    universeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    universeText: {
        fontSize: fontSizes.caption,
        fontWeight: '700',
        color: colors.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    expandedUniverse: {
        fontSize: fontSizes.caption,
        fontWeight: '700',
        color: colors.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        marginBottom: 8,
    },
    universeDot: {
        color: 'rgba(0,255,255,0.4)',
        fontSize: fontSizes.small,
    },
    summary: {
        fontSize: fontSizes.small,
        color: colors.textSecondary,
        lineHeight: 20,
    },
    spiceRating: {
        fontSize: fontSizes.small,
        marginBottom: 4,
    },
    actions: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    actionsLeft: {
        flexDirection: 'row',
        gap: 20,
    },
    actionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },

});

export default StoryTile;