import React, { useState, useEffect } from 'react';
import { View, Switch, TouchableOpacity, ScrollView, Modal, StyleSheet, Dimensions, TouchableWithoutFeedback } from 'react-native';
import { Text } from '@/components/common/AppText';

import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import MenuHeader from '../../components/common/MenuHeader';
import Screen from '../../components/common/Screen';
import { spacing } from '../../theme/spacing';


import {
    getFavoriteThreshold,
    saveFavoriteThreshold,
    DEFAULT_THRESHOLD,
} from '../../hooks/queries/useFavoritedStories';

import {
    getDefaultPlaybackSpeed,
    saveDefaultPlaybackSpeed,
    getAutoplayEnabled,
    saveAutoplayEnabled,
} from '../../lib/audioSettings';
import { getHapticsEnabled, saveHapticsEnabled, hapticsAvailable } from '../../lib/haptics';

import { useQueryClient } from '@tanstack/react-query';

import { useDownloads } from '../../hooks/queries/useDownloads';
import {
    getOfflineEnabled,
    saveOfflineEnabled,
    getWifiOnly,
    saveWifiOnly,
    formatBytes,
    STORAGE_LIMIT_BYTES,
} from '../../lib/offlineStorage';
import { syncDownloads, clearAllDownloads } from '../../hooks/queries/useDownloads';

import { useApp } from '../../context/AppContext';
import PINEntryModal from '../../components/settings/PINEntryModal';
import PINSetupModal from '../../components/settings/PINSetupModal';

import { resetTips } from '../../tips/tipsStore';
import { showChip } from '../../lib/chip';
import { colors } from '@/theme/colors';
import { fontSizes, gradients } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import Icon from '@/components/common/Icon';
import PaywallModal from '@/components/common/PaywallModal';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSheetDrag } from '@/hooks/useSheetDrag';
import { MATURE_CONTENT_ENABLED } from '@/lib/matureContent';
import Animated from 'react-native-reanimated';

const { width } = Dimensions.get('window');


// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type SheetType = 'playbackSpeed' | 'favoriteThreshold' | null;
type PlaybackSpeed = 0.75 | 1 | 1.25 | 1.5 | 2;
type AudioQuality  = 'Low' | 'Standard' | 'High';

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <View style={styles.section}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <View style={styles.sectionCard}>{children}</View>
    </View>
);

const RowDivider = () => <View style={styles.divider} />;

const ToggleRow = ({
    icon,
    label,
    description,
    value,
    onChange,
    disabled,
    iconColor,
}: {
    icon: any;
    label: string;
    description?: string;
    value: boolean;
    onChange: (v: boolean) => void;
    disabled?: boolean;
    iconColor?: string;
}) => (
    <View style={[styles.row, disabled && { opacity: 0.4 }]}>
        <View
            style={styles.rowLeft}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            <View style={styles.rowIcon}>
                <Icon
                    name={icon}
                    size={iconSize.lg}
                    color={iconColor ?? colors.textSecondary}
                />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel}>{label}</Text>
                {description ? (
                    <Text style={styles.rowDescription}>{description}</Text>
                ) : null}
            </View>
        </View>
        <Switch
            accessibilityLabel={label}
            accessibilityHint={description}
            value={value}
            onValueChange={disabled ? undefined : onChange}
            disabled={disabled}
            trackColor={{ false: '#333', true: iconColor ? `${iconColor}66` : 'rgba(0,255,255,0.4)' }}
            thumbColor={value ? (iconColor ?? colors.accent) : '#888'}
            ios_backgroundColor={colors.gray33}
        />
    </View>
);

const SelectRow = ({
    icon,
    label,
    value,
    onPress,
}: {
    icon: any;
    label: string;
    value: string;
    onPress: () => void;
}) => (
    <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPress}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
    >
        <View style={styles.rowLeft}>
            <View style={styles.rowIcon}>
                <Icon name={icon} size={iconSize.lg} color={colors.textSecondary} />
            </View>
            <Text style={styles.rowLabel}>{label}</Text>
        </View>
        <View style={styles.rowRight}>
            <Text style={styles.rowValue}>{value}</Text>
            <Icon name="chevron-right" size={iconSize.xs} color={colors.textSecondary} />
        </View>
    </TouchableOpacity>
);

const ActionRow = ({
    icon,
    label,
    description,
    badge,
    onPress,
    iconColor,
    destructive,
}: {
    icon: any;
    label: string;
    description?: string;
    badge?: string;
    onPress: () => void;
    iconColor?: string;
    destructive?: boolean;
}) => (
    <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPress}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={badge ? `${label}, ${badge}` : label}
        accessibilityHint={description}
    >
        <View style={styles.rowLeft}>
            <View style={styles.rowIcon}>
                <Icon
                    name={icon}
                    size={iconSize.lg}
                    color={iconColor ?? colors.textSecondary}
                />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, destructive && { color: colors.danger }]}>{label}</Text>
                {description ? <Text style={styles.rowDescription}>{description}</Text> : null}
            </View>
        </View>
        <View style={styles.rowRight}>
            {badge ? (
                <View style={styles.badge}>
                    <Text style={styles.badgeText}>{badge}</Text>
                </View>
            ) : null}
            <Icon name="chevron-right" size={iconSize.xs} color={colors.textSecondary} />
        </View>
    </TouchableOpacity>
);

const Sheet = ({
    visible,
    onClose,
    title,
    children,
}: {
    visible: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
}) => {
    const insets = useSafeAreaInsets();
    const { gesture, sheetStyle } = useSheetDrag(onClose, visible);
    return (
        <Modal
            visible={visible}
            transparent
            animationType="slide"
            onRequestClose={onClose}
        >
          <GestureHandlerRootView style={{ flex: 1 }}>
            <TouchableWithoutFeedback onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
                <View style={styles.sheetBackdrop} />
            </TouchableWithoutFeedback>
            <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom + 20 }, sheetStyle]}>
              <GestureDetector gesture={gesture}>
                <View collapsable={false}>
                <View style={styles.sheetHandle} />
                <View style={styles.sheetHeader}>
                    <Text style={styles.sheetTitle}>{title}</Text>
                    <TouchableOpacity
                        onPress={onClose}
                        hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                        accessibilityRole="button"
                        accessibilityLabel="Close"
                    >
                        <Icon name="close" size={iconSize.sm} color={colors.textSecondary} />
                    </TouchableOpacity>
                </View>
                </View>
              </GestureDetector>
                {children}
            </Animated.View>
          </GestureHandlerRootView>
        </Modal>
    );
};

const OptionPill = ({
    label,
    active,
    onPress,
}: {
    label: string;
    active: boolean;
    onPress: () => void;
}) => (
    <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPress}
        style={[styles.optionPill, active && styles.optionPillActive]}
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityState={{ checked: active }}
    >
        <Text style={[styles.optionPillText, active && styles.optionPillTextActive]}>
            {label}
        </Text>
        {active && (
            <Icon name="check" size={iconSize.xs} color={colors.accent} style={{ marginLeft: 8 }} />
        )}
    </TouchableOpacity>
);

// ---------------------------------------------------------------------------
// Erotic content section — separate component to keep render clean
// ---------------------------------------------------------------------------

const EroticSection = ({
    onOpenPinEntry,
    onOpenPinSetup,
    onOpenPinRemove,
}: {
    onOpenPinEntry: () => void;
    onOpenPinSetup: () => void;
    onOpenPinRemove: () => void;
}) => {
    const {
        isUnderAge,
        eroticEnabled,
        eroticPinEnabled,
        eroticUnlockedThisSession,
        eroticInPlaylist,
        setEroticEnabled,
        setEroticInPlaylist,
        isPremium,
    } = useApp();
    const [paywallOpen, setPaywallOpen] = useState(false);

    const EROTIC_ORANGE = '#ff7c2a';
    const isLocked = eroticPinEnabled && !eroticUnlockedThisSession;

    // When PIN is set and session is not unlocked, show a single locked row
    if (isLocked) {
        return (
            <Section title="Erotic Content">
                <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={onOpenPinEntry}
                    style={styles.row}
                    accessibilityRole="button"
                    accessibilityLabel="Locked. Enter your PIN to change erotic content settings"
                >
                    <View style={styles.rowLeft}>
                        <View style={styles.rowIcon}>
                            <Icon name="lock" size={iconSize.lg} color={EROTIC_ORANGE} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.rowLabel}>Locked</Text>
                            <Text style={styles.rowDescription}>
                                Enter your PIN to change erotic content settings
                            </Text>
                        </View>
                    </View>
                    <Icon name="chevron-right" size={iconSize.xs} color={colors.textSecondary} />
                </TouchableOpacity>
            </Section>
        );
    }

    return (
        <Section title="Erotic Content">

            {/* Main toggle */}
            <ToggleRow
                icon="fire"
                label="Show Erotic Content"
                description={
                    isUnderAge
                        ? 'Not available for users under 18'
                        : isPremium
                            ? 'Allow erotic stories to appear in the app'
                            : 'A Premium feature. Tap to see Premium.'
                }
                value={eroticEnabled}
                onChange={(on: boolean) => (on && !isPremium ? setPaywallOpen(true) : setEroticEnabled(on))}
                disabled={isUnderAge}
                iconColor={EROTIC_ORANGE}
            />

            {/* PIN lock — available whether erotic content is on or off, so a parent can lock it OFF */}
            {!isUnderAge && (
                <>
                    <RowDivider />
                    {eroticPinEnabled ? (
                        <ActionRow
                            icon="lock"
                            label="Remove PIN"
                            description="Erotic content will no longer need a PIN to turn on"
                            onPress={onOpenPinRemove}
                            iconColor={EROTIC_ORANGE}
                            destructive
                        />
                    ) : (
                        <ActionRow
                            icon="lock-open"
                            label="Lock with PIN"
                            description="Require a PIN to turn erotic content on. Handy if someone else uses your account."
                            onPress={onOpenPinSetup}
                            iconColor={EROTIC_ORANGE}
                        />
                    )}
                </>
            )}

            {/* Playlist option — only when erotic is enabled */}
            {eroticEnabled && (
                <>
                    <RowDivider />

                    {/* Include in playlist */}
                    <ToggleRow
                        icon="list"
                        label="Include in Playlist"
                        description="Include erotic stories in your pinned playlist autoplay"
                        value={eroticInPlaylist}
                        onChange={setEroticInPlaylist}
                        iconColor={EROTIC_ORANGE}
                    />
                </>
            )}
            <PaywallModal visible={paywallOpen} onClose={() => setPaywallOpen(false)} />
        </Section>
    );
};

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

const AppSettings = ({ navigation }: any) => {

    // ── Sheet state ───────────────────────────────────────────────────────────
    const [activeSheet, setActiveSheet] = useState<SheetType>(null);
    const open  = (sheet: SheetType) => setActiveSheet(sheet);
    const close = () => setActiveSheet(null);

    // ── Erotic PIN modal state ────────────────────────────────────────────────
    const [pinEntryVisible, setPinEntryVisible] = useState(false);
    const [pinSetupVisible, setPinSetupVisible] = useState(false);
    const [pinRemoveVisible, setPinRemoveVisible] = useState(false);

    // ── Content settings ──────────────────────────────────────────────────────
    const [autoPlay,        setAutoPlay]        = useState(false);
    const [downloadOnWifi,  setDownloadOnWifi]  = useState(true);

    // ── Playback settings ─────────────────────────────────────────────────────
    const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
    const [sleepTimer,    setSleepTimer]    = useState(false);
    const [skipSilence,   setSkipSilence]   = useState(false);

    // ── Audio settings ────────────────────────────────────────────────────────
    const [audioQuality, setAudioQuality] = useState<AudioQuality>('Standard');
    const [boostVolume,  setBoostVolume]  = useState(false);

    // ── Notification settings ─────────────────────────────────────────────────
    const [newReleases,      setNewReleases]      = useState(true);
    const [recommendations,  setRecommendations]  = useState(true);
    const [activityAlerts,   setActivityAlerts]   = useState(false);

    // ── Appearance ────────────────────────────────────────────────────────────

    const { lockEroticSession } = useApp();

    // Leaving this screen re-locks the erotic settings, so a phone a parent just unlocked is not left open.
    useEffect(() => () => lockEroticSession(), []);   // eslint-disable-line react-hooks/exhaustive-deps

    const PLAYBACK_SPEEDS: PlaybackSpeed[] = [0.75, 1, 1.25, 1.5, 2];
    const AUDIO_QUALITIES: AudioQuality[]  = ['Low', 'Standard', 'High'];

    const queryClient = useQueryClient();
    const [favoriteThreshold, setFavoriteThreshold] = useState(DEFAULT_THRESHOLD);

    const [offlineEnabled, setOfflineEnabled] = useState(true);
    const [wifiOnly, setWifiOnly] = useState(true);
    const [haptics, setHaptics] = useState(true);
    const { totalSize, refresh: refreshDownloads } = useDownloads();

    useEffect(() => {
        getFavoriteThreshold().then(setFavoriteThreshold);
        getDefaultPlaybackSpeed().then(v => setPlaybackSpeed(v as PlaybackSpeed));
        getOfflineEnabled().then(setOfflineEnabled);
        getWifiOnly().then(setWifiOnly);
        getHapticsEnabled().then(setHaptics);
        getAutoplayEnabled().then(setAutoPlay);
    }, []);

    const handleThresholdChange = async (value: number) => {
        setFavoriteThreshold(value);
        await saveFavoriteThreshold(value);
        queryClient.invalidateQueries({ queryKey: ['favoritedStories'] });
        close();
    };

    const handleAutoPlayChange = async (value: boolean) => {
        setAutoPlay(value);
        await saveAutoplayEnabled(value);
    };

    const handleOfflineToggle = async (value: boolean) => {
        setOfflineEnabled(value);
        await saveOfflineEnabled(value);
        if (!value) {
            await clearAllDownloads();
            await refreshDownloads();
        } else {
            syncDownloads().catch(() => {});
        }
    };

    const handleHapticsToggle = async (value: boolean) => {
        setHaptics(value);
        await saveHapticsEnabled(value);
    };

    const handleWifiOnlyToggle = async (value: boolean) => {
        setWifiOnly(value);
        await saveWifiOnly(value);
        if (!value && offlineEnabled) syncDownloads().catch(() => {});
    };

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        <Screen>
            <LinearGradient
                colors={gradients.screen.colors}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ flex: 1 }}
            >
                <MenuHeader title="Settings" navigation={navigation} />

                <ScrollView
                    contentContainerStyle={styles.scrollContent}
                    showsVerticalScrollIndicator={false}
                >

                    {/* ── Library ── */}
                    <Section title="Library">
                        <SelectRow
                            icon="star"
                            label="Favorites Threshold"
                            value={`${favoriteThreshold}★`}
                            onPress={() => open('favoriteThreshold')}
                        />
                    </Section>

                    {/* ── Downloads ── */}
                    <Section title="Downloads">
                        <ToggleRow
                            icon="download"
                            label="Offline Listening"
                            description="Automatically download pinned stories for offline playback"
                            value={offlineEnabled}
                            onChange={handleOfflineToggle}
                        />
                        <RowDivider />
                        <ToggleRow
                            icon="wifi"
                            label="Download on Wi-Fi only"
                            description="Saves mobile data. Pinned stories wait for Wi-Fi, then download on their own"
                            value={wifiOnly}
                            onChange={handleWifiOnlyToggle}
                        />
                        <RowDivider />
                        <View style={styles.row}>
                            <View style={styles.rowLeft}>
                                <View style={styles.rowIcon}>
                                    <Icon name="hdd" size={iconSize.lg} color={colors.textSecondary} />
                                </View>
                                <Text style={styles.rowLabel}>Storage Used</Text>
                            </View>
                            <Text style={styles.rowValue}>
                                {formatBytes(totalSize)} of {formatBytes(STORAGE_LIMIT_BYTES)}
                            </Text>
                        </View>
                    </Section>

                    {/* ── Content ── */}
                    <Section title="Content">
                        <ToggleRow
                            icon="play-circle"
                            label="Autoplay Playlist"
                            description="Automatically play the next pinned story when one finishes"
                            value={autoPlay}
                            onChange={handleAutoPlayChange}
                        />
                        {hapticsAvailable() && (
                            <>
                                <RowDivider />
                                <ToggleRow
                                    icon="mobile-alt"
                                    label="Haptic Feedback"
                                    description="A light vibration when you pin, play, rate or save a bookmark"
                                    value={haptics}
                                    onChange={handleHapticsToggle}
                                />
                            </>
                        )}
                    </Section>

                    {/* ── Erotic Content ── */}
                    {MATURE_CONTENT_ENABLED && (
                        <EroticSection
                            onOpenPinEntry={() => setPinEntryVisible(true)}
                            onOpenPinSetup={() => setPinSetupVisible(true)}
                            onOpenPinRemove={() => setPinRemoveVisible(true)}
                        />
                    )}

                    {/* ── Playback ── */}
                    <Section title="Playback">
                        <SelectRow
                            icon="tachometer-alt"
                            label="Default Speed"
                            value={`${playbackSpeed}x`}
                            onPress={() => open('playbackSpeed')}
                        />
                    </Section>

                    {/* ── Help ── */}
                    <Section title="Community">
                        <ActionRow
                            icon="user-slash"
                            label="Blocked commenters"
                            description="See and unblock people whose comments you have hidden"
                            onPress={() => navigation.navigate('BlockedUsersScreen')}
                        />
                    </Section>

                    <Section title="Help">
                        <ActionRow
                            icon="lightbulb"
                            label="Show tips again"
                            description="Replays the short first-use tips that point out controls"
                            onPress={() => { resetTips(); showChip('Tips will show again', 'success'); }}
                        />
                    </Section>

                    {/* ── Notifications ── */}
                    <Section title="Notifications">
                        <ActionRow
                            icon="user"
                            label="Author notifications"
                            description="Choose which followed authors send you a note about new stories"
                            onPress={() => navigation.navigate('AuthorNotificationsScreen')}
                        />
                        <RowDivider />
                        <ActionRow
                            icon="microphone"
                            label="Narrator notifications"
                            description="Choose which followed narrators send you a note about new stories"
                            onPress={() => navigation.navigate('NarratorNotificationsScreen')}
                        />
                        <RowDivider />
                        <ActionRow
                            icon="tags"
                            label="Genre notifications"
                            description="Choose which followed genres send you a note about new stories"
                            onPress={() => navigation.navigate('GenreNotificationsScreen')}
                        />
                    </Section>

                    {/* ── Audio ── */}
                    {/* <Section title="Audio">
                        <ToggleRow
                            icon="volume-up"
                            label="Volume Boost"
                            description="Increase loudness for quiet recordings"
                            value={boostVolume}
                            onChange={setBoostVolume}
                        />
                    </Section> */}

                    <Text style={styles.version}>Version 1.0.0</Text>

                </ScrollView>
            </LinearGradient>

            {/* ── PIN entry modal (unlocks section for session) ── */}
            <PINEntryModal
                visible={pinEntryVisible}
                onSuccess={() => setPinEntryVisible(false)}
                onCancel={() => setPinEntryVisible(false)}
            />

            {/* ── PIN remove modal (a correct PIN removes the lock) ── */}
            <PINEntryModal
                mode="remove"
                visible={pinRemoveVisible}
                onSuccess={() => setPinRemoveVisible(false)}
                onCancel={() => setPinRemoveVisible(false)}
            />

            {/* ── PIN setup modal (creates a new PIN) ── */}
            <PINSetupModal
                visible={pinSetupVisible}
                onSuccess={() => setPinSetupVisible(false)}
                onCancel={() => setPinSetupVisible(false)}
            />

            {/* ── Playback speed sheet ── */}
            <Sheet
                visible={activeSheet === 'playbackSpeed'}
                onClose={close}
                title="Default Playback Speed"
            >
                <Text style={styles.sheetNote}>
                    Applied when you start a new story. You can still change speed during playback.
                </Text>
                {PLAYBACK_SPEEDS.map((speed) => (
                    <OptionPill
                        key={speed}
                        label={`${speed}x`}
                        active={playbackSpeed === speed}
                        onPress={() => {
                            setPlaybackSpeed(speed);
                            saveDefaultPlaybackSpeed(speed);
                            close();
                        }}
                    />
                ))}
            </Sheet>

            {/* ── Favorite threshold sheet ── */}
            <Sheet
                visible={activeSheet === 'favoriteThreshold'}
                onClose={close}
                title="Favorites Threshold"
            >
                <Text style={styles.sheetNote}>
                    Stories you rate at or above this threshold are automatically added to your Favorites.
                </Text>
                {[7, 8, 9, 10].map(value => (
                    <OptionPill
                        key={value}
                        label={`${value} stars and above`}
                        active={favoriteThreshold === value}
                        onPress={() => handleThresholdChange(value)}
                    />
                ))}
            </Sheet>

        </Screen>
    );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({

    scrollContent: {
        paddingBottom: 60,
    },

    section: {
        marginTop: 28,
        paddingHorizontal: spacing.margin,
    },
    sectionTitle: {
        fontSize: fontSizes.caption,
        fontWeight: '600',
        letterSpacing: 1,
        textTransform: 'uppercase',
        color: colors.textSecondary,
        marginBottom: 10,
        marginLeft: 4,
    },
    sectionCard: {
        backgroundColor: colors.surface2,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        overflow: 'hidden',
    },

    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 14,
        minHeight: 56,
    },
    rowLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        marginRight: 12,
    },
    rowIcon: {
        width: 32,
        height: 32,
        borderRadius: radius.sm,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    rowLabel: {
        fontSize: fontSizes.body,
        color: colors.textPrimary,
        fontWeight: '500',
    },
    rowDescription: {
        fontSize: fontSizes.caption,
        color: colors.textSecondary,
        marginTop: 2,
        lineHeight: 17,
    },
    rowRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    rowValue: {
        fontSize: fontSizes.small,
        color: colors.textSecondary,
    },
    divider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: colors.surface3,
        marginLeft: 58,
    },

    badge: {
        backgroundColor: 'rgba(255,124,42,0.15)',
        borderRadius: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderWidth: 1,
        borderColor: 'rgba(255,124,42,0.3)',
    },
    badgeText: {
        color: colors.warning,
        fontSize: fontSizes.caption,
        fontWeight: '600',
    },

    // Sheet
    sheetBackdrop: {
        ...StyleSheet.absoluteFillObject,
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
    sheetHandle: {
        width: 36,
        height: 4,
        borderRadius: 2,
        backgroundColor: colors.white30,
        alignSelf: 'center',
        marginBottom: 20,
    },
    sheetHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 16,
    },
    sheetTitle: {
        fontSize: fontSizes.subtitle,
        fontWeight: '700',
        color: colors.textPrimary,
    },
    sheetNote: {
        fontSize: fontSizes.small,
        color: colors.textSecondary,
        lineHeight: 20,
        marginBottom: 20,
    },

    optionPill: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 14,
        paddingHorizontal: 16,
        borderRadius: radius.md,
        backgroundColor: colors.surface2,
        borderWidth: 1,
        borderColor: colors.border,
        marginBottom: 8,
    },
    optionPillActive: {
        backgroundColor: 'rgba(0,255,255,0.08)',
        borderColor: colors.accent,
    },
    optionPillText: {
        fontSize: fontSizes.body,
        color: colors.grayCC,
        fontWeight: '500',
    },
    optionPillTextActive: {
        color: colors.accent,
        fontWeight: '600',
    },

    version: {
        textAlign: 'center',
        color: colors.textSecondary,
        fontSize: fontSizes.caption,
        marginTop: 40,
    },
});

export default AppSettings;