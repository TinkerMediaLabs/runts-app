import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import { SkeletonRows } from '../../components/common/Skeleton';
import SharedEmptyState from '../../components/common/EmptyState';
import { View, FlatList, TouchableOpacity, StyleSheet, Dimensions, ActivityIndicator, Modal, TouchableWithoutFeedback, ScrollView } from 'react-native';
import { Text } from '@/components/common/AppText';

import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  withSpring,
  withTiming,
  withSequence,
  interpolate,
  Extrapolation,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Screen      from '@/components/common/Screen';
import StoryTile   from '../../components/story/StoryTile';
import SearchInput from '../../components/common/SearchInput';
import FollowBadge from '../../components/common/FollowBadge';
import { useIsTagFollowed } from '../../hooks/queries/useTagFollowing';
import ScreenHeader from '../../components/common/ScreenHeader';

import { useStoryImage }  from '../../hooks/queries/useStoryImage';
import { useAuthorNames } from '../../hooks/queries/useAuthorNames';
import { usePrimaryTags } from '../../hooks/queries/useTags';
import { useTagNames } from '../../hooks/queries/useTagNames';
import {
  useSearchStories,
  useSearchAuthors,
  useSearchNarrators,
  useSearchTags,
  type SortOption,
  type DurationFilter,
  DURATION_OPTIONS,
} from '../../hooks/queries/useSearch';
import FilterChip from '../../components/common/FilterChip';

import { useAuthorImage } from '../../hooks/queries/useAuthorImage';
import { useNarratorImage } from '../../hooks/queries/useNarratorImage';

import { Analytics } from '@/lib/analytics';

import { spacing } from '@/theme/spacing';

import { useApp } from '@/context/AppContext';

import { CachedImage } from '../../components/common/CachedImage';
import { colors } from '@/theme/colors';
import { fontSizes, gradients } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import Icon from '@/components/common/Icon';
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type TabId = 'stories' | 'authors' | 'narrators' | 'tags';

// icon names come from the Icon component (see components/common/Icon.tsx)
const TABS: { id: TabId; label: string }[] = [
  { id: 'stories',   label: 'Stories'   },
  { id: 'authors',   label: 'Authors'   },
  { id: 'narrators', label: 'Narrators' },
  { id: 'tags',      label: 'Genres'    },
];
// The tabs sit in one large pill; a tile slides between the options.
const PILL_PAD = 4;

const SORT_OPTIONS: { value: SortOption; label: string; icon: any }[] = [
  { value: 'newest',   label: 'Newest First',   icon: 'clock' },
  { value: 'popular',  label: 'Most Popular',   icon: 'fire'  },
  { value: 'shortest', label: 'Shortest First', icon: 'bolt'  },
];


const DEBOUNCE_MS = 300;
const SCRUNCH_END = 60; // scrollY value at which scrunch is complete

const AnimatedFlatList = Animated.createAnimatedComponent(FlatList<any>);

// ---------------------------------------------------------------------------
// SearchStoryItem
// ---------------------------------------------------------------------------

const SearchStoryItem = React.memo(({
  item,
  authorMap,
  tagMap,
}: {
  item: any;
  authorMap: Record<string, string>;
  tagMap: Record<string, string>;
}) => {
  const { data: resolvedImageUri } = useStoryImage(
    item?.imageUri?.startsWith('stories/') ? item.imageUri : null
  );
  const displayImageUri = resolvedImageUri ?? item?.imageUri ?? '';

  return (
    <StoryTile
      id={item.id}
      title={item.title}
      imageUri={displayImageUri}
      primaryTag={tagMap[item.primaryTagId ?? ''] ?? ''}
      secondaryTag={tagMap[item.secondaryTagId ?? ''] ?? ''}
      audioUri={item.audioUri ?? ''}
      summary={item.summary ?? ''}
      author={authorMap[item.authorId ?? ''] ?? ''}
      description={item.description ?? ''}
      duration={item.duration ?? 0}
      numListens={item.numListens ?? 0}
      licenseType={item.licenseType}
      universeId={item.universeId}
      sequenceNumber={item.sequenceNumber}
    />
  );
});

// ---------------------------------------------------------------------------
// SearchAuthorItem
// ---------------------------------------------------------------------------

const SearchAuthorItem = React.memo(({
  item,
  navigation,
}: {
  item: any;
  navigation: any;
}) => {
  const { data: authorImageUrl } = useAuthorImage(item?.profilePicUri);

  return (
    <TouchableOpacity
      activeOpacity={0.75}
      onPress={() => navigation.navigate('AuthorDetails', { id: item.id })}
      style={styles.authorItem}
      accessibilityRole="button"
      accessibilityLabel={`Author ${item.name}`}
      accessibilityHint="Opens author page"
    >
      <CachedImage
        source={
          authorImageUrl
            ? { uri: authorImageUrl }
            : require('../../../assets/images/blankprofile.png')
        }
        style={styles.authorAvatar}
        accessible={false}
        importantForAccessibility="no"
      />
      <View style={styles.authorInfo}>
        <Text style={styles.authorName} numberOfLines={1}>{item.name}</Text>
        {item.bio ? (
          <Text style={styles.authorBio} numberOfLines={2}>{item.bio}</Text>
        ) : null}
      </View>
      <Icon
        name="chevron-right"
        size={iconSize.xs}
        color={colors.textSecondary}
      />
    </TouchableOpacity>
  );
});

// ---------------------------------------------------------------------------
// SearchNarratorItem
// ---------------------------------------------------------------------------

const SearchNarratorItem = React.memo(({
  item,
  navigation,
}: {
  item: any;
  navigation: any;
}) => {
  const { data: narratorImageUrl } = useNarratorImage(item?.profilePicUri);

  return (
    <TouchableOpacity
      activeOpacity={0.75}
      onPress={() => navigation.navigate('NarratorDetails', { id: item.id })}
      style={styles.authorItem}
      accessibilityRole="button"
      accessibilityLabel={`Narrator ${item.name}`}
      accessibilityHint="Opens narrator page"
    >
      <CachedImage
        source={
          narratorImageUrl
            ? { uri: narratorImageUrl }
            : require('../../../assets/images/blankprofile.png')
        }
        style={styles.authorAvatar}
        accessible={false}
        importantForAccessibility="no"
      />
      <View style={styles.authorInfo}>
        <Text style={styles.authorName} numberOfLines={1}>{item.name}</Text>
        {item.bio ? (
          <Text style={styles.authorBio} numberOfLines={2}>{item.bio}</Text>
        ) : null}
      </View>
      <Icon
        name="chevron-right"
        size={iconSize.xs}
        color={colors.textSecondary}
      />
    </TouchableOpacity>
  );
});

// ---------------------------------------------------------------------------
// GenreTile
// ---------------------------------------------------------------------------

const GenreTile = React.memo(({ item, onPress }: { item: any; onPress: () => void }) => {
  const followed = useIsTagFollowed(item.id);
  return (
  <TouchableOpacity
    activeOpacity={0.7}
    onPress={onPress}
    style={styles.genreTile}
    accessibilityRole="button"
    accessibilityLabel={`${item.name}, ${item.storyCount ?? 0} ${(item.storyCount ?? 0) === 1 ? 'story' : 'stories'}${followed ? ', following' : ''}`}
  >
    {followed ? <FollowBadge size={18} /> : null}
    <Text style={[styles.genreTileName, followed && { paddingRight: 22 }]} numberOfLines={1}>{item.name}</Text>
    <Text style={styles.genreTileCount}>
      {item.storyCount ?? 0} {(item.storyCount ?? 0) === 1 ? 'story' : 'stories'}
    </Text>
  </TouchableOpacity>
  );
});

// ---------------------------------------------------------------------------
// SwipeableSheet — shared bottom-sheet shell with swipe-down-to-close,
// used by SortSheet, LengthSheet, and GenreSheet.
// ---------------------------------------------------------------------------

const SwipeableSheet = ({
  visible,
  onClose,
  paddingBottom,
  children,
  extraStyle,
}: {
  visible: boolean;
  onClose: () => void;
  paddingBottom: number;
  children: React.ReactNode;
  extraStyle?: any;
}) => {
  const translateY = useSharedValue(0);

  useEffect(() => {
    if (visible) translateY.value = 0;
  }, [visible]);

  const panGesture = Gesture.Pan()
    .onUpdate((e) => {
      if (e.translationY > 0) {
        translateY.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (e.translationY > 100 || e.velocityY > 800) {
        translateY.value = withTiming(600, { duration: 200 }, (finished) => {
          if (finished) runOnJS(onClose)();
        });
      } else {
        translateY.value = withTiming(0, { duration: 200 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <TouchableWithoutFeedback onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
          <View style={styles.sheetBackdrop} />
        </TouchableWithoutFeedback>
        <Animated.View style={[styles.sheet, extraStyle, { paddingBottom }, sheetStyle]}>
          <GestureDetector gesture={panGesture}>
            <View style={styles.sheetHandleArea}>
              <View style={styles.sheetHandle} />
            </View>
          </GestureDetector>
          {children}
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// SortSheet
// ---------------------------------------------------------------------------

  const SortSheet = ({
    visible,
    current,
    onSelect,
    onClose,
  }: {
    visible: boolean;
    current: SortOption;
    onSelect: (s: SortOption) => void;
    onClose: () => void;
  }) => {
    const insets = useSafeAreaInsets();
    return (
      <SwipeableSheet visible={visible} onClose={onClose} paddingBottom={insets.bottom + 20}>
        <Text style={styles.sheetTitle}>Sort Stories</Text>
        {SORT_OPTIONS.map(opt => (
          <TouchableOpacity
            key={opt.value}
            activeOpacity={0.7}
            onPress={() => { onSelect(opt.value); onClose(); }}
            style={styles.sheetOption}
            accessibilityRole="radio"
            accessibilityLabel={opt.label}
            accessibilityState={{ checked: current === opt.value }}
          >
            <View style={styles.sheetOptionLeft}>
              <Icon
                name={opt.icon}
                size={iconSize.sm}
                color={current === opt.value ? colors.accent : colors.textSecondary}
              />
              <Text style={[
                styles.sheetOptionText,
                current === opt.value && styles.sheetOptionTextActive,
              ]}>
                {opt.label}
              </Text>
            </View>
            {current === opt.value && (
              <Icon name="check" size={iconSize.sm} color={colors.accent} />
            )}
          </TouchableOpacity>
        ))}
      </SwipeableSheet>
    );
  };

// ---------------------------------------------------------------------------
// LengthSheet
// ---------------------------------------------------------------------------

  const LengthSheet = ({
    visible,
    current,
    onSelect,
    onClose,
  }: {
    visible: boolean;
    current: DurationFilter;
    onSelect: (d: DurationFilter) => void;
    onClose: () => void;
  }) => {
    const insets = useSafeAreaInsets();
    return (
      <SwipeableSheet visible={visible} onClose={onClose} paddingBottom={insets.bottom + 20}>
        <Text style={styles.sheetTitle}>Story Length</Text>
        {DURATION_OPTIONS.map(opt => (
          <TouchableOpacity
            key={opt.value}
            activeOpacity={0.7}
            onPress={() => { onSelect(opt.value); onClose(); }}
            style={styles.sheetOption}
            accessibilityRole="radio"
            accessibilityLabel={opt.label}
            accessibilityState={{ checked: current === opt.value }}
          >
            <Text style={[
              styles.sheetOptionText,
              current === opt.value && styles.sheetOptionTextActive,
            ]}>
              {opt.label}
            </Text>
            {current === opt.value && (
              <Icon name="check" size={iconSize.sm} color={colors.accent} />
            )}
          </TouchableOpacity>
        ))}
      </SwipeableSheet>
    );
  };

// ---------------------------------------------------------------------------
// GenreSheet
// ---------------------------------------------------------------------------

const GenreSheet = ({
  visible,
  tags,
  current,
  onSelect,
  onClose,
}: {
  visible: boolean;
  tags: any[];
  current: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
}) => {
  const insets = useSafeAreaInsets();
  return (
    <SwipeableSheet
      visible={visible}
      onClose={onClose}
      paddingBottom={insets.bottom + 20}
      extraStyle={styles.sheetHalf}
    >
      <Text style={styles.sheetTitle}>Genre</Text>
      <ScrollView showsVerticalScrollIndicator={false}>
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => { onSelect(null); onClose(); }}
          style={styles.sheetOption}
          accessibilityRole="radio"
          accessibilityLabel="All Genres"
          accessibilityState={{ checked: current === null }}
        >
          <Text style={[
            styles.sheetOptionText,
            current === null && styles.sheetOptionTextActive,
          ]}>
            All Genres
          </Text>
          {current === null && (
            <Icon name="check" size={iconSize.sm} color={colors.accent} />
          )}
        </TouchableOpacity>
        {tags.map(tag => (
          <TouchableOpacity
            key={tag.id}
            activeOpacity={0.7}
            onPress={() => { onSelect(tag.id); onClose(); }}
            style={styles.sheetOption}
            accessibilityRole="radio"
            accessibilityLabel={tag.name}
            accessibilityState={{ checked: current === tag.id }}
          >
            <Text style={[
              styles.sheetOptionText,
              current === tag.id && styles.sheetOptionTextActive,
            ]}>
              {tag.name}
            </Text>
            {current === tag.id && (
              <Icon name="check" size={iconSize.sm} color={colors.accent} />
            )}
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SwipeableSheet>
  );
};

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------

const EmptyState = ({ icon, title, subtitle }: {
  icon: any;
  title: string;
  subtitle?: string;
}) => (
  <SharedEmptyState
    icon={<Icon name={icon} size={40} color={colors.textSecondary} />}
    title={title}
    body={subtitle}
  />
);

// ---------------------------------------------------------------------------
// Main Screen
// ---------------------------------------------------------------------------

const SearchScreen = ({ navigation }: any) => {


  const { eroticEnabled } = useApp();

  // ── Input & debounce ─────────────────────────────────────────────────────
  const [inputValue,     setInputValue]     = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(inputValue.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [inputValue]);

  useEffect(() => {
      if (debouncedQuery.length > 0) {
          const tab = activeTab === 'tags' ? 'genres' : activeTab;
          Analytics.searchPerformed({ tab, queryLength: debouncedQuery.length });
      }
  }, [debouncedQuery]);

  const inputRef = useRef<any>(null);
  // The field takes focus natively on mount (autoFocus below), so the keyboard opens straight away. This is only a
  // backup if the first focus is lost to the screen transition. It must NOT wait for InteractionManager: that waits
  // for the story, author and genre searches to finish, which is why typing used to be blocked for a few seconds.
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 150);
    return () => clearTimeout(t);
  }, []);

  // ── Scroll-based scrunch ──────────────────────────────────────────────────
  // Shared scrollY drives all scrunch animations.
  // Reset to 0 on tab change so the bar re-expands.
  const scrollY = useSharedValue(0);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  // Filter bar paddingVertical: 10 (=20 total) → 4 (=8 total)
  const filterBarScrollStyle = useAnimatedStyle(() => ({
    paddingVertical: interpolate(
      scrollY.value,
      [0, SCRUNCH_END],
      [10, 4],
      Extrapolation.CLAMP
    ),
  }));

  // ── Tabs ──────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<TabId>('stories');
  const tabIndicatorX  = useSharedValue(0);
  const contentOpacity = useSharedValue(1);
  // The pill's measured width decides the size of each option and how far the tile slides.
  const [pillWidth, setPillWidth] = useState(0);
  const segWidth = pillWidth > 0 ? (pillWidth - PILL_PAD * 2) / TABS.length : 0;

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tabIndicatorX.value }],
  }));

  const contentStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const handleTabPress = useCallback((tab: TabId, index: number) => {
    if (tab === activeTab) return;
    contentOpacity.value = withSequence(
      withTiming(0, { duration: 80  }),
      withTiming(1, { duration: 160 })
    );
    tabIndicatorX.value = withSpring(index * segWidth, {
      damping: 22,
      stiffness: 240,
      mass: 0.8,
    });
    // Re-expand the scrunch when switching tabs
    scrollY.value = withTiming(0, { duration: 200 });
    setActiveTab(tab);
  }, [activeTab, segWidth]);

  // If the pill is resized (rotation, split screen) put the tile straight on the active option.
  useEffect(() => {
    tabIndicatorX.value = TABS.findIndex(tb => tb.id === activeTab) * segWidth;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segWidth]);

  // Filter bar tab-visibility (hidden on non-stories tabs)
  const filterBarOpacity = useSharedValue(1);
  const filterBarTabStyle = useAnimatedStyle(() => ({
    opacity:   filterBarOpacity.value,
    maxHeight: interpolate(filterBarOpacity.value, [0, 1], [0, 80], Extrapolation.CLAMP),
    overflow: 'hidden',
  }));

  useEffect(() => {
    filterBarOpacity.value = activeTab === 'stories'
      ? withTiming(1, { duration: 200 })
      : withTiming(0, { duration: 150 });
  }, [activeTab]);

  // ── Filters ───────────────────────────────────────────────────────────────
  const [sortBy,        setSortBy]        = useState<SortOption>('newest');
  const [duration,      setDuration]      = useState<DurationFilter>('any');
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [showSortSheet, setShowSortSheet] = useState(false);

  const [showLengthSheet, setShowLengthSheet] = useState(false);
  const [showGenreSheet, setShowGenreSheet] = useState(false);

  // ── Supporting data ───────────────────────────────────────────────────────
  const { data: primaryTags } = usePrimaryTags();



  // ── Search queries (lazy per tab) ─────────────────────────────────────────
const {
    data: storyData,
    isLoading: storiesLoading,
    isFetchingNextPage: storiesFetchingMore,
    fetchNextPage: fetchMoreStories,
    hasNextPage: hasMoreStories,
} = useSearchStories({
    query:    debouncedQuery,
    sortBy,
    tagId:    selectedTagId,
    duration,
    enabled:  true,
});


const {
    data: authorData,
    isLoading: authorsLoading,
    isFetchingNextPage: authorsFetchingMore,
    fetchNextPage: fetchMoreAuthors,
    hasNextPage: hasMoreAuthors,
} = useSearchAuthors({
    query:   debouncedQuery,
    enabled: true,
});

const {
    data: narratorData,
    isLoading: narratorsLoading,
    isFetchingNextPage: narratorsFetchingMore,
    fetchNextPage: fetchMoreNarrators,
    hasNextPage: hasMoreNarrators,
} = useSearchNarrators({
    query:   debouncedQuery,
    enabled: true,
});

const {
    data: tagData,
    isLoading: tagsLoading,
    isFetchingNextPage: tagsFetchingMore,
    fetchNextPage: fetchMoreTags,
    hasNextPage: hasMoreTags,
} = useSearchTags({
    query:   debouncedQuery,
    enabled: true,
});

const storyItems = useMemo(() => {
    const all = storyData?.pages.flatMap(p => p.items) ?? [];
    if (eroticEnabled) return all;
    return all.filter((s: any) => s.isErotic !== 'true');
}, [storyData, eroticEnabled]);

  const allTagIds = useMemo(() => {
      return storyItems.flatMap((s: any) => [s.primaryTagId, s.secondaryTagId]);
  }, [storyItems]);

  const { data: tagMap = {} } = useTagNames(allTagIds);
  const { data: authorMap = {} } = useAuthorNames(storyItems.map((s: any) => s.authorId));

const authorResults = useMemo(() => {
    return authorData?.pages.flatMap(p => p.items) ?? [];
}, [authorData]);

const narratorResults = useMemo(() => {
    return narratorData?.pages.flatMap(p => p.items) ?? [];
}, [narratorData]);

const filteredTagResults = useMemo(() => {
    const all = tagData?.pages.flatMap(p => p.items) ?? [];
    return all.filter((t: any) => !t.isErotic);
}, [tagData]);

  // ── Render helpers ────────────────────────────────────────────────────────
  const renderStory = useCallback(({ item }: any) => (
    <SearchStoryItem item={item} authorMap={authorMap} tagMap={tagMap} />
  ), [authorMap, tagMap]);

  const renderAuthor = useCallback(({ item }: any) => (
    <SearchAuthorItem item={item} navigation={navigation} />
  ), [navigation]);

  const renderNarrator = useCallback(({ item }: any) => (
    <SearchNarratorItem item={item} navigation={navigation} />
  ), [navigation]);

  const renderTag = useCallback(({ item }: any) => (
    <GenreTile
      item={item}
      onPress={() => navigation.navigate('TagHomeScreen', { id: item.id, name: item.name })}
    />
  ), [navigation]);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <Screen>
      <LinearGradient
        colors={gradients.screen.colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ flex: 1 }}
      >

        {/* ── Header ── */}
        <ScreenHeader>
          <View style={{ flex: 1 }}>
            <SearchInput
              ref={inputRef}
              autoFocus
              value={inputValue}
              onChangeText={setInputValue}
              placeholder="Stories, authors, narrators, genres…"
              maxLength={50}
              showClear
            />
          </View>
        </ScreenHeader>

        {/* ── Tab bar ─────────────────────────────────────────────────────────
            One large pill; a tile slides between the options. Result counts are hidden for now. */}
        <View style={styles.tabPillWrap}>
          <View style={styles.tabPill} onLayout={e => setPillWidth(e.nativeEvent.layout.width)}>
            {segWidth > 0 && (
              <Animated.View pointerEvents="none" style={[styles.tabTile, { width: segWidth }, indicatorStyle]} />
            )}
            {TABS.map((tab, i) => {
              const isActive = activeTab === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  activeOpacity={0.7}
                  onPress={() => handleTabPress(tab.id, i)}
                  style={styles.tab}
                  accessibilityRole="tab"
                  accessibilityLabel={tab.label}
                  accessibilityState={{ selected: isActive }}
                >
                  <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]} numberOfLines={1}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* ── Filter bar ──────────────────────────────────────────────────────
            Two animated wrappers:
            1. filterBarTabStyle  — fades out entirely on non-stories tabs
            2. filterBarScrollStyle — reduces paddingVertical 10→4 as user scrolls */}
        <Animated.View
          style={filterBarTabStyle}
          pointerEvents={activeTab === 'stories' ? 'auto' : 'none'}
        >
          <Animated.View style={filterBarScrollStyle}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterBar}
            >
             <FilterChip
                label={`${SORT_OPTIONS.find(o => o.value === sortBy)?.label ?? 'Sort'} ▾`}
                active={sortBy !== 'newest'}
                onPress={() => setShowSortSheet(true)}
                icon={'sort' as any}
            />
            <View style={styles.filterDivider} />
            <FilterChip
                label={`${DURATION_OPTIONS.find(o => o.value === duration)?.label ?? 'Length'} ▾`}
                active={duration !== 'any'}
                onPress={() => setShowLengthSheet(true)}
            />
            <View style={styles.filterDivider} />
            <FilterChip
                label={`${selectedTagId ? ((primaryTags ?? []).find(t => t.id === selectedTagId)?.name ?? 'Genre') : 'All Genres'} ▾`}
                active={selectedTagId !== null}
                onPress={() => setShowGenreSheet(true)}
            />
            </ScrollView>
          </Animated.View>
        </Animated.View>

        {/* ── Results ── */}
        <Animated.View style={[{ flex: 1 }, contentStyle]}>

          {activeTab === 'stories' && (
            storiesLoading ? (
              <SkeletonRows count={6} />
            ) : (
              <AnimatedFlatList
                data={storyItems}
                renderItem={renderStory}
                keyExtractor={(item: any) => item.id ?? item.title}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                onEndReached={() => {
                  if (hasMoreStories && !storiesFetchingMore) fetchMoreStories();
                }}
                onEndReachedThreshold={0.4}
                contentContainerStyle={styles.listContent}
                ListFooterComponent={
                  storiesFetchingMore
                    ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
                    : undefined
                }
                ListEmptyComponent={
                  <EmptyState
                    icon={'headphones' as any}
                    title={debouncedQuery.length > 0
                      ? `No stories found for "${debouncedQuery}"`
                      : 'No stories found'}
                    subtitle={debouncedQuery.length > 0
                      ? 'Try a different search or adjust your filters'
                      : 'Adjust your filters to see stories'}
                  />
                }
              />
            )
          )}

          {activeTab === 'authors' && (
            authorsLoading ? (
              <SkeletonRows count={6} />
            ) : (
             <AnimatedFlatList
              data={authorResults}
              renderItem={renderAuthor}
              keyExtractor={(item: any) => item.id}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              onScroll={scrollHandler}
              scrollEventThrottle={16}
              onEndReached={() => {
                  if (hasMoreAuthors && !authorsFetchingMore) fetchMoreAuthors();
              }}
              onEndReachedThreshold={0.4}
              contentContainerStyle={styles.listContent}
              ListFooterComponent={
                  authorsFetchingMore
                      ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
                      : undefined
              }
              ListEmptyComponent={
                  <EmptyState
                    icon={'user-edit' as any}
                    title={debouncedQuery.length >= 2
                      ? `No authors found for "${debouncedQuery}"`
                      : 'Search for an author'}
                    subtitle={debouncedQuery.length >= 2
                      ? 'Try a different name'
                      : 'Type at least 2 characters to search'}
                  />
                }
              />
            )
          )}

          {activeTab === 'narrators' && (
            narratorsLoading ? (
              <SkeletonRows count={6} />
            ) : (
              <AnimatedFlatList
                data={narratorResults}
                renderItem={renderNarrator}
                keyExtractor={(item: any) => item.id}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                onEndReached={() => {
                  if (hasMoreNarrators && !narratorsFetchingMore) fetchMoreNarrators();
                }}
                onEndReachedThreshold={0.4}
                contentContainerStyle={styles.listContent}
                ListFooterComponent={
                  narratorsFetchingMore
                    ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
                    : undefined
                }
                ListEmptyComponent={
                  <EmptyState
                    icon={'headphones' as any}
                    title={debouncedQuery.length >= 2
                      ? `No narrators found for "${debouncedQuery}"`
                      : 'Search for a narrator'}
                    subtitle={debouncedQuery.length >= 2
                      ? 'Try a different name'
                      : 'Type at least 2 characters to search'}
                  />
                }
              />
            )
          )}

          {activeTab === 'tags' && (
            tagsLoading ? (
              <SkeletonRows count={6} />
            ) : (
             <AnimatedFlatList
                data={filteredTagResults}
                renderItem={renderTag}
                numColumns={2}
                columnWrapperStyle={styles.genreRow}
                keyExtractor={(item: any) => item.id}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                onEndReached={() => {
                    if (hasMoreTags && !tagsFetchingMore) fetchMoreTags();
                }}
                onEndReachedThreshold={0.4}
                contentContainerStyle={styles.genreListContent}
                ListFooterComponent={
                    tagsFetchingMore
                        ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
                        : undefined
                }
                ListEmptyComponent={
                  <EmptyState
                    icon={'tag' as any}
                    title={debouncedQuery.length >= 2
                      ? `No genres found for "${debouncedQuery}"`
                      : 'Search for a genre'}
                    subtitle={debouncedQuery.length >= 2
                      ? 'Try a different name'
                      : 'Type at least 2 characters to search'}
                  />
                }
              />
            )
          )}

        </Animated.View>

        <SortSheet
          visible={showSortSheet}
          current={sortBy}
          onSelect={setSortBy}
          onClose={() => setShowSortSheet(false)}
        />

        <LengthSheet
          visible={showLengthSheet}
          current={duration}
          onSelect={setDuration}
          onClose={() => setShowLengthSheet(false)}
      />

      <GenreSheet
          visible={showGenreSheet}
          tags={(primaryTags ?? []).filter(tag => !tag.isErotic)}
          current={selectedTagId}
          onSelect={setSelectedTagId}
          onClose={() => setShowGenreSheet(false)}
      />

      </LinearGradient>
    </Screen>
  );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({

  tabPillWrap: {
    paddingHorizontal: spacing.margin,
    paddingTop: 4,
    paddingBottom: 10,
  },
  tabPill: {
    flexDirection: 'row',
    padding: PILL_PAD,
    borderRadius: radius.pill,
    backgroundColor: colors.surface2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tabTile: {
    position: 'absolute',
    top: PILL_PAD,
    bottom: PILL_PAD,
    left: PILL_PAD,
    borderRadius: radius.pill,
    backgroundColor: colors.surface3,
  },
  tab: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: fontSizes.caption,
    fontWeight: '600',
    color: colors.textSecondary,
    letterSpacing: 0.2,
  },
  tabLabelActive: {
    color: colors.accent,
  },

  filterBar: {
    paddingHorizontal: spacing.margin,
    gap: 4,
    flexDirection: 'row',
    alignItems: 'center',
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.xl,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  filterChipText: {
    fontSize: fontSizes.caption,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: colors.textOnAccent,
  },
  filterDivider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
    backgroundColor: colors.surface3,
    marginHorizontal: 4,
  },

  listContent: {
    paddingBottom: 120,
  },
  // Genre tiles sit in a grid, so give them room under the tab bar.
  genreListContent: {
    paddingTop: 16,
    paddingBottom: 120,
  },
  loadingCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 60,
  },

  authorItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.margin,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    gap: 14,
  },
  authorAvatar: {
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: colors.surface3,
    borderWidth: 1,
    borderColor: 'rgba(0,255,255,0.15)',
  },
  authorInfo: {
    flex: 1,
    gap: 3,
  },
  authorName: {
    fontSize: fontSizes.body,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  authorBio: {
    fontSize: fontSizes.caption,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.margin * 3,
    marginTop: 80,
    gap: 12,
  },
  emptyTitle: {
    fontSize: fontSizes.body,
    fontWeight: '700',
    color: colors.textSecondary,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: fontSizes.small,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },

  sheetBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.surface1,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 12,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.border,
  },
  sheetHalf: {
    maxHeight: '50%',
},
  sheetHandleArea: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.fillStrong,
  },
  sheetTitle: {
    fontSize: fontSizes.subtitle,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 16,
  },
  sheetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  sheetOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  sheetOptionText: {
    fontSize: fontSizes.body,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  sheetOptionTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
  genreRow: {
    justifyContent: 'space-between',
    paddingHorizontal: spacing.margin,
},
genreTile: {
    width: '48%',
    backgroundColor: colors.surface2,
    borderRadius: radius.lg,
    borderWidth: 0.5,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 12,
},
genreTileName: {
    fontSize: fontSizes.body,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
    textTransform: 'capitalize',
},
genreTileCount: {
    fontSize: fontSizes.caption,
    color: colors.textSecondary,
},
});

export default SearchScreen;