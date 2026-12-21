import React, { useState } from 'react';
import { View, StyleSheet, Dimensions, TouchableOpacity } from 'react-native';
import { Text } from '@/components/common/AppText';

import Animated, {
    useSharedValue,
    useAnimatedStyle,
    withTiming,
    interpolate,
    Extrapolation,
    Easing,
} from 'react-native-reanimated';

import Carousel       from 'react-native-reanimated-carousel';
import { LinearGradient } from 'expo-linear-gradient';

import Icon from '@/components/common/Icon';

import { useOpenStory } from '@/hooks/useStorySource';

import PlayButtonV2 from '../common/PlayButtonV2';
import { Skeleton } from '../common/Skeleton';
import { useStoryImage } from '../../hooks/queries/useStoryImage';
import PinButton from '../common/PinButton';
import { useTipTarget } from '../../tips/useTipTarget';
import { setTipsFlag } from '../../tips/tipsStore';

import { useApp } from '@/context/AppContext';
import { getDurationDisplay, getSpiceDisplay, type ProgressStatus } from '../../lib/storyDisplay';

import { CachedImageBackground } from '../common/CachedImage';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize, layout } from '@/theme/tokens';
import { shareStory } from '@/lib/shareStory';
import PremiumBadge from '@/components/common/PremiumBadge';
import { useShowPremium } from '@/hooks/useShowPremium';
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const { width, height } = Dimensions.get('window');

const CARD_WIDTH  = width * 0.9;
const CARD_HEIGHT = Math.max(layout.heroMinHeight, Math.round(height * layout.heroRatio));
const EXPAND_H    = 120;
const TIMING_CFG  = { duration: 200, easing: Easing.out(Easing.quad) };
const LISTENS_THRESHOLD = 1000;

// The cards to the left and right of the centre card are dimmed, so their images do not bleed into the centre card.
// 1 = fully visible, 0 = invisible. The centre card is always fully visible and the fade follows the swipe.
const SIDE_CARD_OPACITY = 0.35;
// Same layout as the library's "parallax" mode (offset 76, adjacent scale 0.8) plus the fade, so only the opacity differs from before.
const parallaxFade = (value: number) => {
    'worklet';
    const translate = interpolate(value, [-1, 0, 1], [-width + 76, 0, width - 76]);
    const zIndex    = Math.round(interpolate(value, [-1, 0, 1], [0, width, 0], Extrapolation.CLAMP));
    const scale     = interpolate(value, [-1, 0, 1], [0.8, 1, 0.8], Extrapolation.CLAMP);
    const opacity   = interpolate(value, [-1, 0, 1], [SIDE_CARD_OPACITY, 1, SIDE_CARD_OPACITY], Extrapolation.CLAMP);
    return { transform: [{ translateX: translate }, { scale }], zIndex, opacity };
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------


function fmtListens(n: number): string {
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return String(n ?? 0);
}

// ---------------------------------------------------------------------------
// CarouselItem
// ---------------------------------------------------------------------------

type ItemProps = {
    id:             string;
    title:          string;
    primaryTagName: string;
    secondaryTagName: string;
    summary:        string;
    imageUri:       string;
    audioUri:       string;
    author:         string;
    narratorDisplay?: string;
    duration:       number;
    numListens:     number;
    avgRating?:     number | null;
    numRatings?:    number | null;
    spiceRating?:   number | null;
    isPremium?:     boolean;
    isNew?:         boolean;
    progressStatus?: ProgressStatus;
    progressSeconds?: number;
    isFirst?: boolean;
    reason?: string;
};

const CarouselItem = ({
    id, title, primaryTagName, secondaryTagName, summary,
    imageUri, audioUri, author, narratorDisplay, duration,
    numListens, avgRating, numRatings, spiceRating,
    isPremium, isNew, progressStatus = 'none', progressSeconds = 0, isFirst = false, reason = '',
}: ItemProps) => {

    const cardTipRef = useTipTarget(isFirst ? 'foryou-card' : null);
    React.useEffect(() => () => { if (isFirst) setTipsFlag('foryouExpanded', false); }, [isFirst]);

    const openStory = useOpenStory();

    const { data: resolvedImageUri } = useStoryImage(
        imageUri?.startsWith('stories/') ? imageUri : null
    );
    const displayImageUri = resolvedImageUri ?? imageUri;

    const { isPremium: userIsPremium } = useApp();
    const showPremium = useShowPremium(id, isPremium);
    const isLocked = showPremium && !userIsPremium;

    const expandProgress = useSharedValue(0);
    const isExpanded     = useSharedValue(false);

    const toggleExpand = () => {
        const next = !isExpanded.value;
        isExpanded.value     = next;
        if (isFirst) setTipsFlag('foryouExpanded', next);
        expandProgress.value = withTiming(next ? 1 : 0, TIMING_CFG);
    };

    const handleShare = async () => {
    await shareStory(id, title);
};

    const expandStyle = useAnimatedStyle(() => ({
        height:  interpolate(expandProgress.value, [0, 1], [0, EXPAND_H]),
        opacity: interpolate(expandProgress.value, [0, 0.3], [0, 1]),
    }));

    const gradientStyle = useAnimatedStyle(() => ({
        height: interpolate(expandProgress.value, [0, 1], [CARD_HEIGHT * 0.68, CARD_HEIGHT]),
    }));

    const chevronStyle = useAnimatedStyle(() => ({
        transform: [{ rotate: `${interpolate(expandProgress.value, [0, 1], [0, 180])}deg` }],
    }));

    const hasRating = avgRating != null && avgRating > 0;
    const showListens = (numListens ?? 0) >= LISTENS_THRESHOLD;
    const durationDisplay = getDurationDisplay(duration, progressStatus, progressSeconds);

    return (
        <View style={styles.itemWrapper} ref={cardTipRef as any} collapsable={false}>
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
                                size={11}
                                color={durationDisplay.color}
                               
                            />
                            <Text style={[styles.durationText, { color: durationDisplay.color }]}>
                                {durationDisplay.text}
                            </Text>
                        </View>
                    )}

                    <Animated.View
                        style={[styles.gradientContainer, gradientStyle]}
                        pointerEvents="none"
                    >
                        <LinearGradient
                            colors={[
                                'transparent',
                                'rgba(0,0,0,0.4)',
                                'rgba(0,0,0,0.88)',
                                'rgba(0,0,0,0.98)',
                            ]}
                            locations={[0, 0.3, 0.65, 1]}
                            style={StyleSheet.absoluteFill}
                        />
                    </Animated.View>

                    <TouchableOpacity
                        onPress={() => openStory(id, 'for_you')}
                        style={styles.imageTap}
                        activeOpacity={1}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${title}${author ? `, by ${author}` : ''}${reason ? `. ${reason}` : ''}`}
                        accessibilityActions={[{ name: 'toggle', label: 'Show or hide details' }]}
                        onAccessibilityAction={(e) => {
                            if (e.nativeEvent.actionName === 'toggle') toggleExpand();
                        }}
                    />

                    <TouchableOpacity
                        onPress={toggleExpand}
                        activeOpacity={0.9}
                        style={styles.infoPanel}
                        accessible={false}
                    >
                        {reason ? <Text style={styles.reason} numberOfLines={1}>{reason}</Text> : null}

                        {/* Title row */}
                        <View style={styles.titleRow}>
                            <Text style={styles.title} numberOfLines={2}>{title}</Text>
                            <Animated.View style={[styles.chevron, chevronStyle]}>
                                <Icon
                                    name="chevron-down"
                                    size={iconSize.xs}
                                    color={colors.textSecondary}
                                   
                                />
                            </Animated.View>
                        </View>

                        {/* Author + Narrator */}
                        <View style={[styles.metaRow, styles.authorRow]}>
                            <Icon
                                name="book-open" weight="fill"
                                size={10}
                                color={colors.textSecondary}
                               
                            />
                            <Text style={styles.metaText}>{author}</Text>
                            {narratorDisplay ? (
                                <>
                                    <View style={styles.metaDot} />
                                    <Icon
                                        name="microphone"
                                        size={10}
                                        color={colors.textSecondary}
                                       
                                    />
                                    <Text style={styles.metaText}>{narratorDisplay}</Text>
                                </>
                            ) : null}
                        </View>

                        {/* Stats row: tags · rating · listens (if threshold met) */}
                        <View style={styles.metaRow}>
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

                            {hasRating && (
                                <>
                                    <View style={styles.metaDot} />
                                    <Icon
                                        name="star" weight="fill"
                                        size={10}
                                        color={colors.gold} />
                                    <Text style={[styles.metaText, { color: colors.gold }]}>
                                        {(avgRating as number).toFixed(1)}
                                    </Text>
                                </>
                            )}

                            {getSpiceDisplay(spiceRating) ? (
                                <>
                                    <View style={styles.metaDot} />
                                    <Text style={styles.metaText}>{getSpiceDisplay(spiceRating)}</Text>
                                </>
                            ) : null}

                            {showListens && (
                                <>
                                    <View style={styles.metaDot} />
                                    <Icon
                                        name="headphones"
                                        size={10}
                                        color={colors.textSecondary}
                                       
                                    />
                                    <Text style={styles.metaText}>{fmtListens(numListens)}</Text>
                                </>
                            )}
                        </View>

                        {/* Expanded section */}
                        <Animated.View style={[styles.expandClip, expandStyle]}>
                            <View style={styles.expandInner}>
                                <Text style={styles.summary} numberOfLines={3}>
                                    {summary}
                                </Text>
                                <View style={[styles.actions, isLocked && { justifyContent: 'flex-end' }]}>
                                    {!isLocked && (
                                        <PlayButtonV2
                                            id={id}
                                            duration={duration}
                                            author={author}
                                            audioUri={audioUri}
                                            imageUri={displayImageUri}
                                            isPremium={isPremium}
                                        />
                                    )}
                                    <View style={styles.iconActions}>
                                        <PinButton storyId={id} size={20} tipTarget={isFirst ? 'foryou-pin' : undefined} />
                                        <TouchableOpacity
                                            style={styles.iconBtn}
                                            activeOpacity={0.7}
                                            onPress={handleShare}
                                            accessibilityRole="button"
                                            accessibilityLabel="Share story"
                                            hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                                        >
                                            <Icon name="share" size={iconSize.md} color={colors.textStrong} />
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            </View>
                        </Animated.View>
                    </TouchableOpacity>

                </CachedImageBackground>
            ) : (
                <Skeleton width={CARD_WIDTH} height={CARD_HEIGHT} radius={radius.lg} />
            )}
        </View>
    );
};

// ---------------------------------------------------------------------------
// ForYouCarousel
// ---------------------------------------------------------------------------

const ForYouCarousel = ({ stories, tagMap }: {
    stories: any[];
    tagMap:  Record<string, string>;
}) => {

    const renderItem = ({ item, index }: any) => (
        <CarouselItem
            isFirst={index === 0}
            id={item?.id}
            title={item?.title}
            imageUri={item?.imageUri ?? ''}
            primaryTagName={item?.primaryTagName ?? ''}
            secondaryTagName={item?.secondaryTagName ?? ''}
            audioUri={item?.audioUri ?? ''}
            summary={item?.summary ?? ''}
            author={item?.authorName ?? ''}
            narratorDisplay={item?.narratorDisplay ?? ''}
            duration={item?.duration ?? 0}
            numListens={item?.numListens ?? 0}
            avgRating={item?.avgRating}
            spiceRating={item?.spiceRating}
            numRatings={item?.numRatings}
            isPremium={item?.isPremium === true}
            isNew={item?.isNew === true}
            progressStatus={item?.progressStatus ?? 'none'}
            progressSeconds={item?.progressSeconds ?? 0}
            reason={item?.reasonLabel ?? ''}
        />
    );

    return (
        <View style={styles.container}>
            <Carousel
                data={stories ?? []}
                renderItem={renderItem}
                width={width}
                height={CARD_HEIGHT}
                scrollAnimationDuration={1000}
                pagingEnabled
                snapEnabled
                customAnimation={parallaxFade}
                style={{ width }}
                // react-native-reanimated-carousel 4.x types this as the old gesture-handler builder; gesture-handler 3 renamed
                // that type but still hands the carousel the old builder at runtime, so the call works. Hence `any` here.
                // Carousel 5.x replaced this API (no width/height/customAnimation); porting to it is a later job.
                onConfigurePanGesture={(panGesture: any) => {
                    panGesture.activeOffsetX([-10, 10]);
                }}
            />
        </View>
    );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({

    container: {
        alignItems: 'center',
    },
    itemWrapper: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },

card: {
    width:           CARD_WIDTH,
    height:          CARD_HEIGHT,
    borderRadius:    radius.lg,
    overflow:        'hidden',
    justifyContent:  'flex-end',
    backgroundColor: colors.surface1,
    borderWidth:     0.5,
    borderColor:     colors.borderSubtle,
},
    cardImage: {
        borderRadius: radius.lg,
    },

    // ── NEW badge ──────────────────────────────────────────────────────────────
    newBadge: {
        position:       'absolute',
        top:            12,
        left:           12,
        backgroundColor: colors.tealScrim,
        borderRadius: radius.xl,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderWidth: 1,
        borderColor: colors.accent,
        zIndex: 2,
    },
    newBadgeText: {
        fontSize:   fontSizes.micro,
        fontWeight: '800',
        color:      colors.textPrimary,
        letterSpacing: 0.5,
    },

    // ── Duration pill ─────────────────────────────────────────────────────────
    durationPill: {
        position:       'absolute',
        top:            12,
        right:          12,
        flexDirection:  'row',
        alignItems:     'center',
        gap:            4,
        backgroundColor: 'rgba(0,0,0,0.65)',
        borderRadius:   radius.xl,
        paddingHorizontal: 8,
        paddingVertical:   4,
        borderWidth:    StyleSheet.hairlineWidth,
        borderColor:    colors.borderSubtle,
    },
    durationText: {
        fontSize:   fontSizes.micro,
        fontWeight: '600',
        letterSpacing: 0.3,
    },

    gradientContainer: {
        position: 'absolute',
        bottom: 0,
        left:   0,
        right:  0,
    },

    imageTap: {
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 100,
    },

    // ── Info panel ────────────────────────────────────────────────────────────
    infoPanel: {
        paddingHorizontal: 14,
        paddingTop:        10,
        paddingBottom:     10,
    },

    reason: {
        fontSize:      fontSizes.micro,
        color:         colors.accent,
        fontWeight:    '700',
        letterSpacing: 0.3,
        marginBottom:  3,
    },

    titleRow: {
        flexDirection:  'row',
        alignItems:     'flex-start',
        justifyContent: 'space-between',
        marginBottom:   2,
    },
    title: {
        flex:       1,
        fontSize:   fontSizes.subtitle,
        fontWeight: '700',
        color:      colors.textPrimary,
        marginRight: 8,
        letterSpacing: 0.1,
    },
    chevron: {
        paddingTop: 3,
    },

    metaRow: {
        flexDirection: 'row',
        alignItems:    'center',
        gap:           5,
        marginBottom:  3,
    },
    // Author sits close under the title; the genre tags get more room below it.
    authorRow: {
        marginBottom: 8,
    },
    metaText: {
        fontSize: fontSizes.caption,
        color:    colors.textSecondary,
    },
    metaDot: {
        width:        3,
        height:       3,
        borderRadius: 1.5,
        backgroundColor: colors.fillStrong,
    },

    tagPill: {
        backgroundColor: colors.fill,
        borderRadius:    radius.md,
        paddingHorizontal: 7,
        paddingVertical:   2,
    },
    tagPillText: {
        fontSize:      fontSizes.micro,
        color:         colors.textStrong,
        fontWeight:    '600',
        textTransform: 'capitalize',
    },

    // ── Expanded ──────────────────────────────────────────────────────────────
    expandClip: {
        overflow:      'hidden',
        justifyContent: 'flex-end',
    },
    expandInner: {
        paddingVertical: 10,
        gap:             10,
        height:          '100%',
        justifyContent:  'space-between',
    },
    summary: {
        fontSize:  fontSizes.small,
        color:     colors.textStrong,
        lineHeight: 19,
    },
    actions: {
        flexDirection:  'row',
        alignItems:     'center',
        justifyContent: 'space-between',
    },
    iconActions: {
        flexDirection: 'row',
        gap:           20,
        alignItems:    'center',
    },
    iconBtn: {
        padding: 4,
    },
});

export default ForYouCarousel;