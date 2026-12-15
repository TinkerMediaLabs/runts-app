import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '@/components/common/AppText';

import Icon from '@/components/common/Icon';
import { LinearGradient } from 'expo-linear-gradient';

import { useOpenStory } from '@/hooks/useStorySource';

import LoadingItem from '../common/LoadingItem';
import { spacing } from '../../theme/spacing';
import { useStoryImage } from '../../hooks/queries/useStoryImage';

import { getDurationDisplay, getSpiceDisplay, type ProgressStatus } from '../../lib/storyDisplay';
import { CachedImageBackground } from '../common/CachedImage';
import PremiumBadge from '../common/PremiumBadge';
import { useShowPremium } from '@/hooks/useShowPremium';
import { colors } from '@/theme/colors';
import { fontSizes, layout } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
const CARD_WIDTH  = layout.tileWidth;
const CARD_HEIGHT = layout.tileHeight;


// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const HorzStoryTile = ({
    title,
    primaryTagName,
    secondaryTagName,
    imageUri,
    id,
    duration,
    avgRating,
    spiceRating,
    author,
    isNew,
    isPremium = false,
    progressStatus = 'none',
    progressSeconds = 0,
}: any) => {

    const openStory = useOpenStory();
    const showPremium = useShowPremium(id, isPremium);

    const { data: resolvedImageUri } = useStoryImage(
        imageUri?.startsWith('stories/') ? imageUri : null
    );
    const displayImageUri = resolvedImageUri ?? imageUri;

    const hasRating = avgRating != null && avgRating > 0;
    const durationDisplay = getDurationDisplay(duration, progressStatus, progressSeconds);

    return (
        <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => openStory(id)}
            style={styles.wrapper}
            accessibilityRole="button"
            accessibilityLabel={[
                title,
                author ? `by ${author}` : null,
                durationDisplay,
                hasRating ? `rated ${(avgRating as number).toFixed(1)} out of 10` : null,
                isNew ? 'new' : null,
            ].filter(Boolean).join(', ')}
            accessibilityHint="Opens the story"
        >
            {displayImageUri ? (
                <CachedImageBackground
                    source={{ uri: displayImageUri }}
                    style={styles.card}
                    imageStyle={styles.cardImage}
                >
                    {/* NEW badge — top left */}
                    {isNew && (
                        <View style={styles.newBadge} pointerEvents="none">
                            <Text style={styles.newBadgeText}>NEW</Text>
                        </View>
                    )}

                    {/* PREMIUM across the middle of the cover */}
                    {showPremium && <PremiumBadge />}

                    {/* Duration / progress pill — top right */}
                    {duration > 0 && (
                        <View style={styles.durationPill} pointerEvents="none">
                            <Icon
                                name={durationDisplay.icon}
                                size={10}
                                color={durationDisplay.color}
                               
                            />
                            <Text style={[styles.durationText, { color: durationDisplay.color }]}>
                                {durationDisplay.text}
                            </Text>
                        </View>
                    )}

                    <LinearGradient
                        colors={[
                            'transparent',
                            'rgba(0,0,0,0.3)',
                            'rgba(0,0,0,0.82)',
                            'rgba(0,0,0,0.97)',
                        ]}
                        locations={[0.2, 0.45, 0.75, 1]}
                        style={StyleSheet.absoluteFill}
                        pointerEvents="none"
                    />

                    <View style={styles.info}>
                        {/* Title */}
                        <Text style={styles.title} numberOfLines={3}>
                            {title}
                        </Text>

                        {/* Author */}
                        {author ? (
                            <View style={styles.authorRow}>
                                <Icon
                                    name="book-open" weight="fill"
                                    size={11}
                                    color={colors.textSecondary}
                                   
                                />
                                <Text style={styles.authorText} numberOfLines={1}>{author}</Text>
                            </View>
                        ) : null}

                        {/* Tags */}
                        {(primaryTagName || secondaryTagName) ? (
                            <View style={styles.tagRow}>
                                 {getSpiceDisplay(spiceRating) ? (
                                    <Text style={styles.tagPillText}>{getSpiceDisplay(spiceRating)}</Text>
                                ) : null}
                                {primaryTagName ? (
                                    <View style={styles.tagPill}>
                                        <Text style={styles.tagPillText}>{primaryTagName}</Text>
                                    </View>
                                ) : null}
                                {secondaryTagName ? (
                                    <View style={styles.tagPill}>
                                        <Text style={styles.tagPillText}>{secondaryTagName}</Text>
                                    </View>
                                ) : null}
                            </View>
                        ) : null}

                        {/* Rating (listens removed entirely for this tile) */}
                        {hasRating && (
                            <View style={styles.statsRow}>
                                <View style={styles.ratingRow}>
                                    <Icon
                                        name="star" weight="fill"
                                        size={9}
                                        color={colors.gold} />
                                    <Text style={styles.ratingText}>
                                        {(avgRating as number).toFixed(1)}
                                    </Text>
                                </View>
                            </View>
                        )}
                    </View>
                </CachedImageBackground>
            ) : (
                <LoadingItem height={CARD_HEIGHT} width={CARD_WIDTH} radius={14} />
            )}
        </TouchableOpacity>
    );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
    wrapper: {
        marginLeft: spacing.margin,
    },
    card: {
        width:           CARD_WIDTH,
        height:          CARD_HEIGHT,
        borderRadius:    radius.lg,
        overflow:        'hidden',
        justifyContent:  'flex-end',
        backgroundColor: colors.surface2,
        borderWidth:     0.5,
        borderColor:     colors.borderSubtle,
    },
    cardImage: {
        borderRadius: radius.lg,
    },

    // ── NEW badge ──────────────────────────────────────────────────────────────
    newBadge: {
        position:       'absolute',
        top:            10,
        left:           10,
        backgroundColor: colors.tealScrim,
        borderWidth: 1,
        borderColor: colors.accent,
        borderRadius:   radius.xl,
        paddingHorizontal: 7,
        paddingVertical:   3,
        zIndex: 2,
    },
    newBadgeText: {
        fontSize:   fontSizes.micro,
        fontWeight: '800',
        color:      colors.textPrimary,
        letterSpacing: 0.4,
    },

    // ── Duration pill ─────────────────────────────────────────────────────────
    durationPill: {
        position:       'absolute',
        top:            10,
        right:          10,
        flexDirection:  'row',
        alignItems:     'center',
        gap:            3,
        backgroundColor: 'rgba(0,0,0,0.62)',
        borderRadius:   radius.xl,
        paddingHorizontal: 7,
        paddingVertical:   3,
        borderWidth:    StyleSheet.hairlineWidth,
        borderColor:    colors.borderSubtle,
    },
    durationText: {
        fontSize:   fontSizes.micro,
        fontWeight: '600',
        letterSpacing: 0.2,
    },

    // ── Info panel ────────────────────────────────────────────────────────────
    info: {
        paddingHorizontal: 10,
        paddingBottom:     10,
        gap:               5,
    },

    tagPill: {
        alignSelf:       'flex-start',
        backgroundColor: colors.fill,
        borderRadius:    radius.sm,
        paddingHorizontal: 6,
        paddingVertical:   2,
    },
    tagRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 4,
    },
    authorRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    authorText: {
        fontSize: fontSizes.caption,
        color: colors.textSecondary,
        flexShrink: 1,
    },
    tagPillText: {
        fontSize:      fontSizes.micro,
        fontWeight:    '600',
        color:         colors.textStrong,
        textTransform: 'capitalize',
    },

    title: {
        fontSize:   fontSizes.small,
        fontWeight: '700',
        color:      colors.textPrimary,
        lineHeight: 18,
        flexShrink: 1,
    },

    statsRow: {
        flexDirection: 'row',
        alignItems:    'center',
        gap:           4,
    },
    ratingRow: {
        flexDirection: 'row',
        alignItems:    'center',
        gap:           3,
    },
    ratingText: {
        fontSize:   fontSizes.micro,
        color:      colors.gold,
        fontWeight: '600',
    },
});

export default HorzStoryTile;