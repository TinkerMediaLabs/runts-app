import React, { useState, useEffect, useRef } from 'react';
import { View, TouchableOpacity, StyleSheet, Dimensions, ScrollView, TouchableWithoutFeedback } from 'react-native';
import { Text } from '@/components/common/AppText';
import { useStoryNarratorNames } from '@/hooks/queries/useStoryNarratorNames';
import { fmtDuration } from '@/lib/storyDisplay';
import NarratorLine from '@/components/story/NarratorLine';

import Animated, {
  useAnimatedStyle,
  interpolate,
  withSpring,
  useAnimatedScrollHandler,
  useSharedValue,
  createAnimatedComponent,
  withTiming,
  Extrapolate,
  runOnJS,
  useDerivedValue,
  useAnimatedReaction,
} from 'react-native-reanimated';

import { useProgress } from '@rntp/player';

import { usePlayerUI } from '@/context/PlayerUIContext';
import { navigate } from '@/navigation/RootNavigator';
import { registerPlayerControls } from '@/features/audio/Playerref';

import { ImageBackground } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';


import { colors } from '@/theme/colors';

import { usePlayer } from '@/context/PlayerContext';
import { audioEngine } from '@/features/audio/audioEngine';

import ProgressBar from './ProgressBar';
import PlayerControls from './PlayerControls';
import PlayerActionsBar from './PlayerActionsBar';
import { PlaybackSpeedSheet, SleepTimerSheet } from './PlayerSheets';
import OptionsModal, { OPTIONS_BUTTON_SIZE } from './OptionsModal';
import { useIsPinned, useTogglePin } from '../../hooks/queries/usePinnedStories';

import ImageColors from 'react-native-image-colors';
import { useStory } from '@/hooks/queries/useStories';
import { useStoryScenes } from '@/hooks/queries/useStoryScenes';
import SceneHero, { announceScene } from '@/features/audio/SceneHero';
import { useTag } from '@/hooks/queries/useTagNames';
import { useStoryWorldTag } from '@/hooks/queries/useStoryWorldTag';
import { useStoryImage } from '@/hooks/queries/useStoryImage';

import RatingModal from './RatingModal';
import BookmarkModal    from './BookmarkModal';
import { useCreateBookmark } from '../../hooks/queries/useBookmarks';

import { CachedImage } from '../../components/common/CachedImage';
import { fontSizes } from '@/theme/tokens';
import { useTipTarget } from '../../tips/useTipTarget';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import { shareStory } from '@/lib/shareStory';
import Icon from '@/components/common/Icon';
const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const MINI_PLAYER_HEIGHT = 70;
const HERO_HEIGHT_RATIO = 0.46; // hero image takes ~46% of screen height
const HERO_MAX_HEIGHT = SCREEN_HEIGHT * HERO_HEIGHT_RATIO;
const HERO_MIN_HEIGHT = SCREEN_HEIGHT * 0.3;
const TITLE_LINE_HEIGHT = 30; // two lines are always reserved for the title

const AnimatedScrollView = Animated.createAnimatedComponent(ScrollView);
const AnimatedImageBackground = createAnimatedComponent(ImageBackground);

export default function TrackPlayerWidget({ expanded }: any) {

  const [gradientColors, setGradientColors] = useState<[string, string, ...string[]]>([
    'transparent',
    '#000000',
    '#000000',
  ]);

  const { expand, collapse } = usePlayerUI();

  const {
    state,
    pause,
    resume,
    setPlaybackRate,
    clearPendingRating,
    clearTrack,
    sleepMinutesLeft,
    sleepEndOfStory,
    setSleepTimer,
    hasNextTrack,
    nextTrackInfo,
    playNext,
  } = usePlayer();

  // useProgress with interval 0 returns shared values that update on the
  // worklet thread — no JS re-renders, no duplicate key spam from the slider.
  const progress = useProgress(0);

  const track = state.currentTrack;
  const [showOptions, setShowOptions] = useState(false);
  const [showSpeed, setShowSpeed] = useState(false);
  const [showSleep, setShowSleep] = useState(false);
  const { data: isPinnedData } = useIsPinned(track?.id ?? '');
  const { toggle: togglePin } = useTogglePin();
  const isPinned = !!isPinnedData;
  const openStoryDetails = () => {
    if (!track) return;
    navigate('StoryScreen', { storyID: track.id, source: 'player' });
    collapsePlayer();
  };

  const [showBookmarkModal,  setShowBookmarkModal]  = useState(false);
  const [bookmarkPosition,   setBookmarkPosition]   = useState(0);
  const { mutateAsync: createBookmark } = useCreateBookmark();

  const handleBookmarkPress = () => {
    const pos = audioEngine.getCurrentPosition();
    setBookmarkPosition(Math.max(0, Math.floor(pos - 8)));   // positionSeconds is an integer in the schema
    setShowBookmarkModal(true);
  };

  const handleShare = async () => {
    if (!track) return;
    await shareStory(track.id, track.title);
  };

  const insets = useSafeAreaInsets();
  const { tabBarHeight } = usePlayerUI();

  const containerHeight = useSharedValue(0);
  const translateY = useSharedValue(0);
  const startY = useSharedValue(0);
  const scrollY = useSharedValue(0);

  // Y-position (within scroll content) after which the floating play button
  // fades in — set to the bottom of the Up Next tile, or the bottom of the
  // primary controls section if there's no next track.
  const floatingThresholdY = useSharedValue(999999);

  const scrollRef = useRef<ScrollView>(null);

  const { data: currentStory } = useStory(track?.id ?? null);
  // Picture-book scenes (only queried when the story has any)
  const { data: scenes = [] } = useStoryScenes(currentStory?.id, (currentStory as any)?.sceneCount);
  const hasScenes = scenes.length > 0;
  const { data: primaryTagData }   = useTag(currentStory?.primaryTagId);
  const { data: secondaryTagData } = useTag(currentStory?.secondaryTagId);
  const { data: worldTag } = useStoryWorldTag(currentStory?.id);

  const { data: narratorNames = [] } = useStoryNarratorNames(currentStory?.id);

  const { data: resolvedNextImageUri } = useStoryImage(
    nextTrackInfo?.artwork?.startsWith('stories/') ? nextTrackInfo.artwork : null  );
  const nextImageDisplayUri = resolvedNextImageUri ?? nextTrackInfo?.artwork ?? '';
  const storyTags = React.useMemo(
    () => [primaryTagData, secondaryTagData].filter((t: any) => !!t && !!t.name) as any[],
    [primaryTagData, secondaryTagData]
  );

  // ── Expand / Collapse ─────────────────────────────────────────────────────
  const expandPlayer = () => {
    translateY.value = withSpring(0, { damping: 28, stiffness: 200, overshootClamping: true });
  };

  const collapsePlayer = () => {
    translateY.value = withSpring(
      containerHeight.value - MINI_PLAYER_HEIGHT,
      { damping: 28, stiffness: 200, overshootClamping: true }
    );
    collapse();
  };

  const controlsRegistered = useRef(false);
  useEffect(() => {
    registerPlayerControls(collapsePlayer, expandPlayer);
    controlsRegistered.current = true;
  }, []);

  // ── Gesture ───────────────────────────────────────────────────────────────
  const didMovePlayer = useSharedValue(false);

  const panGesture = Gesture.Pan()
    .activeOffsetY([5, 9999])
    .onStart((e) => {
      'worklet';
      startY.value = translateY.value - e.translationY;
      didMovePlayer.value = false;
    })
    .onUpdate((e) => {
      'worklet';
      const next = startY.value + e.translationY;
      translateY.value = Math.min(
        containerHeight.value - MINI_PLAYER_HEIGHT,
        Math.max(0, next)
      );
      didMovePlayer.value = true;
    })
    .onEnd((e) => {
      'worklet';
      if (!didMovePlayer.value) return;
      const shouldExpand =
        e.velocityY < -500 || translateY.value < containerHeight.value * 0.4;
      translateY.value = withSpring(
        shouldExpand ? 0 : containerHeight.value - MINI_PLAYER_HEIGHT,
        { damping: 28, stiffness: 200, overshootClamping: true }
      );
    });

  // ── Animation styles ──────────────────────────────────────────────────────
  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const miniStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, containerHeight.value - MINI_PLAYER_HEIGHT],
      [0, 1],
      Extrapolate.CLAMP
    ),
  }));

  // The expanded panel is invisible (opacity 0) when minimized, but its top strip then sits over the bottom tab bar, and
  // its hero picture is a play/pause button: tapping For You, Discover or Library could toggle playback. Invisible must
  // also mean untouchable. This is plain React state set from the animation (pointerEvents inside an animated style
  // was not reliable on Android; see the floating button below).
  const [panelActive, setPanelActive] = useState(false);
  useAnimatedReaction(
    () => containerHeight.value > 0 && translateY.value < containerHeight.value - MINI_PLAYER_HEIGHT - 2,
    (active, previous) => { if (active !== previous) runOnJS(setPanelActive)(active); },
  );

  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, containerHeight.value - MINI_PLAYER_HEIGHT],
      [1, 0],
      Extrapolate.CLAMP
    ),
  }));

  // ── Controls — optimistic toggle for instant visual feedback ──────────────
  // The context's pause()/resume() await the underlying audio engine before
  // updating state, which introduces a real perceptible delay. We track our
  // own local "what the user just tapped" state so the icon flips instantly,
  // while the actual engine call happens in the background — same pattern
  // PinButton uses for its optimistic update.
  const [optimisticPlaying, setOptimisticPlaying] = useState(state.isPlaying);

  useEffect(() => {
    setOptimisticPlaying(state.isPlaying);
  }, [state.isPlaying]);

  const toggle = () => {
    const next = !optimisticPlaying;
    setOptimisticPlaying(next);
    if (next) {
      resume();
    } else {
      pause();
    }
  };

  // The play/pause icon shows for 3s every time the player opens or is maximized from the mini player (and when
  // playback starts), then fades, so people notice the artwork is a button. While paused it stays visible.
  const heroControlsOpacity = useSharedValue(1);
  const artTipRef = useTipTarget('player-art');

  useEffect(() => {
    if (!track) return;
    if (optimisticPlaying) {
      heroControlsOpacity.value = 1;
      // Nothing to fade while the full player is closed; it restarts the moment it is maximized.
      if (!expanded) return;
      const timer = setTimeout(() => {
        heroControlsOpacity.value = withTiming(0, { duration: 400 });
      }, 3000);
      return () => clearTimeout(timer);
    } else {
      heroControlsOpacity.value = withTiming(1, { duration: 200 });
    }
  }, [optimisticPlaying, track, expanded]);

  const heroControlsStyle = useAnimatedStyle(() => ({
    opacity: heroControlsOpacity.value,
  }));

  // ── Scroll parallax ───────────────────────────────────────────────────────
  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = Math.max(0, event.contentOffset.y);
    },
  });

  const heroImageStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: interpolate(
          scrollY.value,
          [-100, 0, 300],
          [-40, 0, 80],
          Extrapolate.CLAMP
        ),
      },
      {
        scale: interpolate(
          scrollY.value,
          [-100, 0],
          [1.2, 1],
          Extrapolate.CLAMP
        ),
      },
    ],
  }));

  // Floating play button — fades in once the user has scrolled past the
  // Up Next tile (or past the primary controls, if there's no next track).
    const floatingButtonStyle = useAnimatedStyle(() => {
      const expandedAmount = interpolate(
        translateY.value,
        [0, containerHeight.value - MINI_PLAYER_HEIGHT],
        [1, 0],
        Extrapolate.CLAMP
      );
      const scrolledPast = interpolate(
        scrollY.value,
        [floatingThresholdY.value - 40, floatingThresholdY.value],
        [0, 1],
        Extrapolate.CLAMP
      );
      const combined = expandedAmount * scrolledPast;
      return {
        opacity: combined,
        // Invisible must also mean untouchable: this button sits over the last tab (Premium) while minimized.
        pointerEvents: combined > 0.5 ? 'box-none' : 'none',
        transform: [{ scale: interpolate(combined, [0, 1], [0.8, 1]) }],
      };
    });

  // ── Artwork colors ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!track?.artwork) return;
    let isMounted = true;
    ImageColors.getColors(track.artwork, {
      fallback: '#000',
      cache: true,
      key: track.id,
    })
      .then(() => {
        if (!isMounted) return;
        setGradientColors(['transparent', 'transparent', '#000']);
      })
      .catch(() => setGradientColors(['transparent', '#000', '#000']));
    return () => { isMounted = false; };
  }, [track]);

  const hasTrack = !!track;
  const miniPlayerBottom = tabBarHeight > 0 ? tabBarHeight - 10 : insets.bottom;

  // Minimum height for the info/controls section so hero + this section
  // always fill at least the full screen, regardless of device size —
  // any additional content (like a long transcript) simply extends below.
  // The hero image takes whatever height is left after the title, buttons and progress bar (measured), so those
  // always fit above the system navigation bar: on a short screen the image shrinks instead of the controls running
  // under the bar. On tall screens it stays at its normal size and the extra room is spread between the controls.
  const [infoHeight, setInfoHeight] = useState(0);
  const HERO_HEIGHT = infoHeight > 0
    ? Math.max(HERO_MIN_HEIGHT, Math.min(HERO_MAX_HEIGHT, SCREEN_HEIGHT - insets.bottom - infoHeight))
    : HERO_MAX_HEIGHT;
  const infoSectionMinHeight = Math.max(0, SCREEN_HEIGHT - HERO_HEIGHT - insets.bottom);

  return (
    <View style={styles.root}>

      <Animated.View
        style={styles.container}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (containerHeight.value === 0) {
            containerHeight.value = h;
            translateY.value = h - MINI_PLAYER_HEIGHT;
            registerPlayerControls(collapsePlayer, expandPlayer);
          }
        }}
      >

        {/* EXPANDED PLAYER */}
        {hasTrack && (
          <Animated.View
            style={[styles.expanded, expandedStyle, containerStyle]}
            pointerEvents={panelActive ? 'auto' : 'none'}
          >

            <AnimatedScrollView
              ref={scrollRef}
              onScroll={onScroll}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={false}
              scrollEnabled={true}
              bounces={true}
            >

              {/* Hero image */}

              <View style={[styles.heroContainer, { height: HERO_HEIGHT }]}>
                  <AnimatedImageBackground
                      source={{ uri: track.artwork }}
                      style={[styles.heroImage, heroImageStyle]}
                      resizeMode="cover"
                      fadeDuration={0}
                  >
                      {hasScenes && <SceneHero scenes={scenes} onSceneChange={announceScene} />}
                      <View style={[styles.overlay, hasScenes && { backgroundColor: 'rgba(0,0,0,0.1)' }]} />

                      {/* Pan-to-collapse zone — scrolls away with the hero image,
                          distinct from the sticky header buttons below */}
                      <View style={[styles.heroHeader, { paddingTop: insets.top + 12 }]}>
                          <GestureDetector gesture={panGesture}>
                              <View style={styles.heroPanZone} />
                          </GestureDetector>

                      </View>

                      <LinearGradient
                          colors={gradientColors}
                          locations={[0, 0.6, 1]}
                          style={styles.gradient}
                      />

                  </AnimatedImageBackground>

                  {/* Entire image is tappable to play/pause — kept OUTSIDE the
                      Reanimated-transformed AnimatedImageBackground, since Android has
                      known touch hit-testing issues for absolutely-positioned children
                      nested inside a transformed parent (same issue we hit with the
                      floating play button). */}
                  <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={toggle}
                      style={styles.heroTouch}
                      accessibilityRole="button"
                      accessibilityLabel={optimisticPlaying ? 'Pause' : 'Play'}
                  >
                      {/* The tip for this control points at the play/pause icon's spot, which stays put even while the icon is faded. */}
                      <View ref={artTipRef} collapsable={false} pointerEvents="none" style={styles.artTipSpot}>
                        <Animated.View style={[heroControlsStyle]}>
                          <Icon
                              name={optimisticPlaying ? 'pause' : 'play'}
                              size={72}
                              color={colors.textPrimary}
                              style={{ opacity: 0.5 }} />
                        </Animated.View>
                      </View>
                  </TouchableOpacity>
              </View>

              {/* INFO */}
              <LinearGradient
                colors={['rgba(0,0,0,0)', '#000', '#000']}
                locations={[0, 0.4, 1]}
                style={styles.contentGradient}
              >
                <View
                  style={[styles.content, { minHeight: infoSectionMinHeight }]}
                  onLayout={(e) => {
                    const h = Math.round(e.nativeEvent.layout.height);
                    setInfoHeight(prev => (Math.abs(prev - h) > 1 ? h : prev));
                  }}>
                  <View>
                    <View style={styles.titlecontainer}>
                        {/* Fixed two-line slot: a one- or two-line title takes the same height, so everything
                            below it (controls, progress bar) sits in the same place for every story. */}
                        <View style={styles.titleSlot}>
                          <Text style={styles.bigTitle} numberOfLines={2} ellipsizeMode="tail">{track.title}</Text>
                        </View>
                      <TouchableWithoutFeedback
                        accessibilityRole="link"
                        accessibilityLabel={`by ${track.artist}`}
                        accessibilityHint="Opens the author page"
                        onPress={() => {
                        if (currentStory?.authorId) {
                          navigate('AuthorDetails', { id: currentStory.authorId });
                          collapsePlayer();
                        }
                      }}>
                        <Text style={styles.artist}>{track.artist}</Text>
                      </TouchableWithoutFeedback>
                      <NarratorLine
                        storyId={currentStory?.id}
                        savedNames={narratorNames}
                        onOpenNarrator={(id) => { navigate('NarratorDetails', { id }); collapsePlayer(); }}
                        textStyle={styles.narrator}
                        containerStyle={{ marginTop: 2 }}
                        iconColor={colors.gray88}
                      />
                      </View>

                    <View style={styles.actioncontainer}>
                    {/* Primary genre, secondary genre and world: each opens its own tag page */}
                    <View style={styles.pillRow}>
                      {storyTags[0]?.name ? (
                        <TouchableWithoutFeedback
                          accessibilityRole="button"
                          accessibilityLabel={`${storyTags[0].name} genre`}
                          accessibilityHint="Opens this tag"
                          onPress={() => {
                            if (currentStory?.primaryTagId) {
                              navigate('TagHomeScreen', { id: currentStory.primaryTagId, name: storyTags[0].name });
                              collapsePlayer();
                            }
                          }}>
                          <View style={[styles.genrePill, storyTags[0]?.isErotic && styles.genrePillErotic]}>
                            <Text style={[styles.genrePillText, storyTags[0]?.isErotic && styles.genrePillTextErotic]}>
                              {storyTags[0].name}
                            </Text>
                          </View>
                        </TouchableWithoutFeedback>
                      ) : null}
                      {storyTags[1]?.name && currentStory?.secondaryTagId ? (
                        <TouchableWithoutFeedback
                          accessibilityRole="button"
                          accessibilityLabel={`${storyTags[1].name} genre`}
                          accessibilityHint="Opens this tag"
                          onPress={() => {
                            navigate('TagHomeScreen', { id: currentStory.secondaryTagId, name: storyTags[1].name });
                            collapsePlayer();
                          }}>
                          <View style={[styles.genrePill, storyTags[1]?.isErotic && styles.genrePillErotic]}>
                            <Text style={[styles.genrePillText, storyTags[1]?.isErotic && styles.genrePillTextErotic]}>
                              {storyTags[1].name}
                            </Text>
                          </View>
                        </TouchableWithoutFeedback>
                      ) : null}
                      {worldTag?.name ? (
                        <TouchableWithoutFeedback
                          accessibilityRole="button"
                          accessibilityLabel={`World: ${worldTag.name}`}
                          accessibilityHint="Opens stories in this world"
                          onPress={() => {
                            navigate('TagHomeScreen', { id: worldTag.id, name: worldTag.name });
                            collapsePlayer();
                          }}>
                          <View style={[styles.genrePill, worldTag.isErotic && styles.genrePillErotic]}>
                            <Text style={[styles.genrePillText, worldTag.isErotic && styles.genrePillTextErotic]}>
                              {worldTag.name}
                            </Text>
                          </View>
                        </TouchableWithoutFeedback>
                      ) : null}
                    </View>

                    </View>

                    <PlayerActionsBar
                      storyId={track.id}
                      onInfo={openStoryDetails}
                      playbackRate={state.playbackRate}
                      onSpeed={() => setShowSpeed(true)}
                      sleepMinutesLeft={sleepMinutesLeft}
                      sleepEndOfStory={sleepEndOfStory}
                      onSleep={() => setShowSleep(true)}
                      onShare={handleShare}
                      onBookmark={handleBookmarkPress}
                    />
                  </View>

                   <View style={styles.controlsSpacing}>
                   <PlayerControls
                        isPlaying={optimisticPlaying}
                        pause={pause}
                        resume={resume}
                        hasNext={false}
                        onNext={undefined}
                      />
                   </View>

                  {/* PROGRESS + PRIMARY PLAY BUTTON + UP NEXT */}
                  <View
                    style={styles.controlbox}
                    onLayout={(e) => {
                      // Only used as the floating-button threshold when
                      // there's no Up Next tile below it.
                      if (!nextTrackInfo) {
                        floatingThresholdY.value = HERO_HEIGHT + e.nativeEvent.layout.y + e.nativeEvent.layout.height;
                      }
                    }}
                  >
                    <ProgressBar progress={progress} isErotic={currentStory?.isErotic === 'true'} loading={!!state.isResuming}/>
                 
                  </View>

                </View>
              </LinearGradient>

              {/* Up Next — deliberately placed BELOW the one-screen info
                  section, as purely scroll-revealed content, so it never
                  pushes the primary controls up from the bottom of the
                  screen regardless of device height. */}
              {nextTrackInfo ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={playNext}
                  accessibilityRole="button"
                  accessibilityLabel={`Up next: ${nextTrackInfo.title}. Play now`}
                  style={[styles.upNextCard, { marginHorizontal: 20, marginTop: 40 }]}
                  onLayout={(e) => {
                    floatingThresholdY.value = HERO_HEIGHT + e.nativeEvent.layout.y + e.nativeEvent.layout.height;
                  }}
                >
                  <Text style={styles.upNextLabel}>Up Next</Text>
                  <View style={styles.upNextRow}>
                    <CachedImage source={{ uri: nextImageDisplayUri }} style={styles.upNextThumb} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={styles.upNextTitle}>
                        {nextTrackInfo.title}
                      </Text>
                      <Text numberOfLines={1} style={styles.upNextMeta}>
                        {nextTrackInfo.artist ?? ''}{nextTrackInfo.duration ? ` · ${fmtDuration(nextTrackInfo.duration)}` : ''}                      </Text>
                    </View>
                    <Icon name="skip-forward" size={20} color={colors.textPrimary} />
                  </View>
                </TouchableOpacity>
              ) : null}

              <View style={{ height: 40 }} />

            {currentStory?.transcript ? (
              <View style={styles.transcriptbox}>
                <Text style={styles.transcriptheader}>Transcript</Text>
                <Text style={styles.transcript}>{currentStory.transcript}</Text>
              </View>
            ) : null}

              <View style={{ height: 100 }} />

            </AnimatedScrollView>

            {/* Sticky chevron — collapses player, always visible regardless
                of scroll position. Matches OptionsModal's button exactly
                (same size/background) for visual consistency, since both
                are now genuinely persistent overlays. */}
            <TouchableOpacity
              onPress={collapsePlayer}
              style={[styles.stickyButton, { top: insets.top + 12, left: 20 }]}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Minimize player"
            >
              <Icon name="chevron-down" size={28} color={colors.textPrimary} />
            </TouchableOpacity>

            {/* Options modal — rendered outside scroll so it overlays
                everything; its own trigger button is already persistent */}
            <OptionsModal
              visible={showOptions}
              onOpen={() => setShowOptions(true)}
              onClose={() => setShowOptions(false)}
              insetsTop={insets.top}
              playbackRate={state.playbackRate}
              onDismiss={() => {
                setShowOptions(false);
                clearTrack();
              }}
              sleepMinutesLeft={sleepMinutesLeft}
              sleepEndOfStory={sleepEndOfStory}
              isPinned={isPinned}
              onInfo={openStoryDetails}
              onTogglePin={() => togglePin(track.id, isPinned)}
              onSpeed={() => setShowSpeed(true)}
              onSleep={() => setShowSleep(true)}
              onShare={handleShare}
              onBookmark={handleBookmarkPress}
            />

            <PlaybackSpeedSheet
              visible={showSpeed}
              onClose={() => setShowSpeed(false)}
              rate={state.playbackRate}
              onSelect={setPlaybackRate}
            />
            <SleepTimerSheet
              visible={showSleep}
              onClose={() => setShowSleep(false)}
              minutesLeft={sleepMinutesLeft}
              endOfStory={sleepEndOfStory}
              onSelect={setSleepTimer}
            />



            <BookmarkModal
              visible={showBookmarkModal}
              positionSeconds={bookmarkPosition}
              onClose={() => setShowBookmarkModal(false)}
              onConfirm={async (name) => {
                if (!track) return;
                await createBookmark({
                  storyId:         track.id,
                  positionSeconds: bookmarkPosition,
                  name,
                });
              }}
            />

          </Animated.View>
        )}

      </Animated.View>
      {/* Floating play/pause — rendered outside the transformed container
          entirely, since Android has known touch hit-testing issues for
          absolutely-positioned children nested inside a Reanimated-driven
          transform. Fades in once Up Next (or the primary controls, if no
          next track) scrolls out of view, and only while expanded. */}
      {hasTrack && (
        <Animated.View
          style={[styles.floatingButtonWrapper, floatingButtonStyle, { bottom: insets.bottom + 24 }]}
          pointerEvents="box-none"
        >
          <TouchableOpacity hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
            onPress={toggle}
            activeOpacity={0.8}
            style={styles.floatingPlayButton}
            accessibilityRole="button"
            accessibilityLabel={optimisticPlaying ? 'Pause' : 'Play'}
          >
            <Icon
                name={optimisticPlaying ? 'pause' : 'play'}
                size={iconSize.sm}
                color={colors.ink}
                style={!optimisticPlaying ? { marginLeft: 2 } : undefined}
            />
        </TouchableOpacity>
        </Animated.View>
      )}

      {/* MINI PLAYER */}
      {hasTrack && (
        <Animated.View
            style={[
                styles.mini,
                miniStyle,
                { bottom: miniPlayerBottom },
            ]}
        >
            <BlurView intensity={80} tint="dark" style={StyleSheet.absoluteFill} />
              <View style={styles.miniTint} pointerEvents="none" />            
              <TouchableWithoutFeedback onPress={expandPlayer} accessible={false}>
                    <View style={styles.miniInner}>
              <CachedImage source={{ uri: track.artwork }} style={styles.miniImage} />
              <View
                style={{ flex: 1 }}
                accessible
                accessibilityRole="button"
                accessibilityLabel={`${track.title}, by ${track.artist}`}
                accessibilityHint="Opens the full player"
                accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={() => expandPlayer()}
              >
                <Text numberOfLines={1} style={styles.title}>
                  {track.title}
                </Text>
                <Text numberOfLines={1} style={styles.artist}>
                  {track.artist}
                </Text>
              </View>
              <TouchableOpacity
                onPress={toggle}
                hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                accessibilityRole="button"
                accessibilityLabel={optimisticPlaying ? 'Pause' : 'Play'}
              >
                <Icon
                  name={optimisticPlaying ? 'pause' : 'play'}
                  size={22}
                  color={colors.textPrimary}
                />
              </TouchableOpacity>
            </View>
          </TouchableWithoutFeedback>
        </Animated.View>
      )}

      {/* Rating modal — rendered independently of player/track state so it
          keeps working correctly even after the player fully closes on
          one-off story completion */}
      <RatingModal
        visible={!!state.pendingRatingStoryId}
        storyId={state.pendingRatingStoryId ?? ''}
        storyTitle={state.pendingRatingTitle ?? ''}
        artwork={state.pendingRatingArtwork ?? undefined}
        onClose={clearPendingRating}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    pointerEvents: 'box-none',
  },
  root: {
    ...StyleSheet.absoluteFillObject,
  },
  title: {
    color: colors.textPrimary,
    fontSize: fontSizes.body,
  },
mini: {
    position: 'absolute',
    height: 64,
    left: 16,
    right: 16,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accent,
    justifyContent: 'center',
    overflow: 'hidden',
    pointerEvents: 'auto',
},
  miniInner: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 10,
      paddingRight:20,
      gap: 10,
  },
  miniImage: {
      width: 44,
      height: 44,
      borderRadius: radius.pill,
  },
  miniTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.7)',
},
  expanded: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.surface0,
  },
  artwork: {
    width: '100%',
    height: 320,
    borderRadius: radius.xl,
    marginTop: 20,
  },
  bigTitle: {
    color: colors.textPrimary,
    fontSize: fontSizes.headline,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: TITLE_LINE_HEIGHT,
  },
  titleSlot: {
    height: TITLE_LINE_HEIGHT * 2,
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  artist: {
    color: colors.grayAA,
    marginTop: 4,
  },
  narrator: {
    color: colors.gray88,
    marginTop: 2,
    fontSize: fontSizes.small,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  heroContainer: {
    width: '100%',
    overflow: 'hidden',
  },
  heroImage: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  heroHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
  },
  heroPanZone: {
    flex: 1,
    height: 60,
  },
  contentGradient: {
    marginTop: -80,
    paddingTop: 80,
  },
  content: {
    paddingHorizontal: 20,
    justifyContent: 'space-between',
  },
  headerbutton: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: radius.xl,
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Sticky chevron — matches OptionsModal's own button exactly, so both
  // persistent header controls look and feel consistent.
  stickyButton: {
    position: 'absolute',
    width: OPTIONS_BUTTON_SIZE,
    height: OPTIONS_BUTTON_SIZE,
    borderRadius: OPTIONS_BUTTON_SIZE / 2,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 20,
  },
  gradient: {
    height: 180,
    width: '100%',
    position: 'absolute',
    bottom: 0,
  },
  artTipSpot: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
  heroTouch: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  titlecontainer: {
    alignItems: 'center',
    marginBottom: 10,
  },
  stickyCenter: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  actionbutton: {},
  actioncontainer: {
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 16,   // space between the primary tag and the actions bar
  },
  // Genre pill — replaces the old plain cyan text tag
  genrePill: {
    backgroundColor: colors.fillFaint,
    borderRadius: radius.xl,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  genrePillErotic: {
    backgroundColor: 'rgba(255,124,42,0.12)',
  },
  genrePillText: {
    fontSize: fontSizes.caption,
    fontWeight: '700',
    color: colors.textStrong,
    textTransform: 'capitalize',
  },
  genrePillTextErotic: {
    color: colors.warning,
  },
  controlbox: {
    marginTop: 20,
  },
  controlsSpacing: {
    marginTop: 24,
  },
  // Up Next — replaces the old "second player controls" skip-next button
  upNextCard: {
    marginTop: 16,
    backgroundColor: colors.fillFaint,
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  upNextLabel: {
    fontSize: fontSizes.caption,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  upNextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  upNextThumb: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surface2,
  },
  upNextTitle: {
    color: colors.textPrimary,
    fontSize: fontSizes.small,
    fontWeight: '600',
  },
  upNextMeta: {
    color: colors.textSecondary,
    fontSize: fontSizes.caption,
    marginTop: 2,
  },
  // Floating play/pause — appears once Up Next / controls scroll away
  floatingButtonWrapper: {
    position: 'absolute',
    right: 20,
    zIndex: 15,
  },
  floatingPlayButton: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.background,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 6,
},
  transcriptbox: {
    marginVertical: 20,
    padding: 20,
    marginHorizontal: 10,
    borderRadius: radius.xl,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  transcriptheader: {
    paddingBottom: 16,
    color: colors.textPrimary,
    fontSize: fontSizes.title,
    fontWeight: '700',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    marginBottom: 16,
  },
  transcript: {
    color: colors.textStrong,
    fontSize: fontSizes.headline,
    lineHeight: 40,
  },
  sleepPill: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 0.5,
    borderColor: colors.border,
  },
  sleepPillText: {
    fontSize: fontSizes.caption,
    color: colors.textPrimary,
    fontWeight: '600',
  },
});