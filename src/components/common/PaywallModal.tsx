/**
 * PaywallModal.tsx
 * Bottom sheet shown when a free user taps a locked story.
 * Presents the premium offering and lets the user subscribe or dismiss.
 */

import { TERMS_URL, PRIVACY_URL } from '../../constants/legal';
import React, { useState, useEffect } from 'react';
import { View, TouchableOpacity, Modal, TouchableWithoutFeedback, StyleSheet, ActivityIndicator, Alert, Linking } from 'react-native';
import { Text } from '@/components/common/AppText';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
    PurchasesService,
    type PurchasesOffering,
    type PurchasesPackage,
} from '@/lib/purchases';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import Icon from '@/components/common/Icon';
import { savingsPercent } from '@/lib/savings';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSheetDrag } from '@/hooks/useSheetDrag';
import { MATURE_CONTENT_ENABLED } from '@/lib/matureContent';
import { Analytics } from '@/lib/analytics';
import { useFreeStory, refreshFreeStory, getFreeStatus } from '@/lib/freeStory';
import { isSlotOpen, msUntilFree, formatWait } from '@/lib/freeStoryRule';

// The sheet never gets shorter when it has less to show (no story title, one plan, plans still loading).
const SHEET_MIN_HEIGHT = 480;

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface Props {
    visible:    boolean;
    onClose:    () => void;
    storyTitle?: string;
}

// ---------------------------------------------------------------------------
// Feature bullets
// ---------------------------------------------------------------------------

const FEATURES = [
    { icon: 'infinity', text: 'Unlimited access to all stories' },
    // The mature section is absent from store builds, so the paywall must not sell it.
    ...(MATURE_CONTENT_ENABLED ? [{ icon: 'fire', text: 'Mature & Erotica Content' }] : []),
];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function PaywallModal({ visible, onClose, storyTitle }: Props) {
    const insets = useSafeAreaInsets();
    const { gesture, sheetStyle } = useSheetDrag(onClose, visible);

    const [offering,         setOffering]         = useState<PurchasesOffering | null>(null);
    const [offeringsLoading, setOfferingsLoading] = useState(true);
    const [purchasing,       setPurchasing]        = useState(false);

    // Free story rule: when their next free story opens. Looked up when the sheet opens, and the wording refreshes every
    // 30 seconds while it is open (a long wait reads as days, a short one as hours and minutes).
    const free = useFreeStory();
    const [, setTick] = useState(0);
    useEffect(() => {
        if (!visible) return;
        refreshFreeStory(true).then(() => {
            const f = getFreeStatus();
            Analytics.paywallViewed({ storyTitle, waitDays: f?.enabled ? Math.ceil(msUntilFree(f) / 86_400_000) : undefined });
        }).catch(() => Analytics.paywallViewed({ storyTitle }));
        const t = setInterval(() => setTick(n => n + 1), 30_000);
        return () => clearInterval(t);
    }, [visible]);
    const freeWait = free?.enabled && !isSlotOpen(free) ? formatWait(msUntilFree(free)) : null;

    useEffect(() => {
        if (!visible) return;
        PurchasesService.getOfferings().then(o => {
            setOffering(o);
            setOfferingsLoading(false);
        });
    }, [visible]);

    const annualPkg  = offering?.availablePackages.find(p => p.packageType === 'ANNUAL')  ?? null;
    const monthlyPkg = offering?.availablePackages.find(p => p.packageType === 'MONTHLY') ?? null;
    // Worked out from the store prices (never typed in), so it follows any price change.
    const savings = savingsPercent(annualPkg?.product.price, monthlyPkg?.product.price);

    const handleSubscribe = async (pkg: PurchasesPackage) => {
        setPurchasing(true);
        try {
            const success = await PurchasesService.purchase(pkg);
            if (success) {
                onClose();
                Alert.alert('Welcome to Premium!', 'You now have unlimited access.');
            }
        } catch (err: any) {
            Alert.alert('Purchase failed', err?.message ?? 'Something went wrong.');
        } finally {
            setPurchasing(false);
        }
    };

    return (
        <Modal
            visible={visible}
            transparent
            animationType="slide"
            onRequestClose={onClose}
        >
          <GestureHandlerRootView style={styles.root}>
            <TouchableWithoutFeedback onPress={onClose} accessibilityRole="button" accessibilityLabel="Close premium offer">
                <View style={styles.backdrop} />
            </TouchableWithoutFeedback>

            <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom + 24, minHeight: SHEET_MIN_HEIGHT + insets.bottom }, sheetStyle]} accessibilityViewIsModal>
              <GestureDetector gesture={gesture}>
                <View collapsable={false}>
                {/* Handle */}
                <View style={styles.handle} />

                {/* Header */}
                <View style={styles.header}>
                    <View style={styles.lockBadge}>
                        <Icon name="lock" size={iconSize.lg} color={colors.accent} />
                    </View>
                    <View style={styles.headerText}>
                        <Text style={styles.title}>Premium Story</Text>
                        {storyTitle && (
                            <Text style={styles.subtitle}>
                                "{storyTitle}" requires a premium subscription
                            </Text>
                        )}
                        {freeWait && (
                            <Text style={styles.freeWait}>Your next free story opens in {freeWait}</Text>
                        )}
                    </View>
                </View>
                </View>
              </GestureDetector>

                {/* Features */}
                <View style={styles.features}>
                    {FEATURES.map(f => (
                        <View key={f.icon} style={styles.featureRow}>
                            <View style={styles.featureIcon}>
                                <Icon name={f.icon as any} size={iconSize.lg} color={colors.accent} />
                            </View>
                            <Text style={styles.featureText}>{f.text}</Text>
                        </View>
                    ))}
                </View>

                {/* Offerings */}
                {offeringsLoading ? (
                    <ActivityIndicator color={colors.accent} style={{ marginVertical: 20 }} />
                ) : !annualPkg && !monthlyPkg ? (
                    <Text style={styles.noPlans}>Plans aren't available right now. Please try again later.</Text>
                ) : (
                    <View style={styles.packages}>
                        {annualPkg && (
                            <TouchableOpacity
                                style={styles.package}
                                activeOpacity={0.7}
                                onPress={() => handleSubscribe(annualPkg)}
                                disabled={purchasing}
                                accessibilityRole="button"
                                accessibilityLabel={`Subscribe annually, ${annualPkg.product.priceString} per year${savings > 0 ? `, save ${savings} percent` : ''}`}
                            >
                                {purchasing ? (
                                    <ActivityIndicator color={colors.accent} />
                                ) : (
                                    <>
                                        <View>
                                            <Text style={styles.packageLabel}>Annual</Text>
                                            {savings > 0 ? <Text style={styles.packageNote}>Save {savings}% vs monthly</Text> : null}
                                        </View>
                                        <View style={styles.packagePriceBlock}>
                                            <Text style={styles.packagePrice}>{annualPkg.product.priceString}</Text>
                                            <Text style={styles.packageNote}>per year</Text>
                                        </View>
                                    </>
                                )}
                            </TouchableOpacity>
                        )}

                        {monthlyPkg && (
                            <TouchableOpacity
                                style={styles.package}
                                activeOpacity={0.7}
                                onPress={() => handleSubscribe(monthlyPkg)}
                                disabled={purchasing}
                                accessibilityRole="button"
                                accessibilityLabel={`Subscribe monthly, ${monthlyPkg.product.priceString} per month`}
                            >
                                <View>
                                    <Text style={styles.packageLabel}>Monthly</Text>
                                </View>
                                <View style={styles.packagePriceBlock}>
                                    <Text style={styles.packagePrice}>{monthlyPkg.product.priceString}</Text>
                                    <Text style={styles.packageNote}>per month</Text>
                                </View>
                            </TouchableOpacity>
                        )}
                    </View>
                )}

                <View style={{ flex: 1 }} />
                <Text style={styles.legalNote}>
                    Subscriptions renew automatically. Cancel anytime in your app store settings.
                </Text>
                <View style={styles.legalLinks}>
                    <Text accessibilityRole="link" style={styles.legalLink} onPress={() => Linking.openURL(TERMS_URL)}>Terms</Text>
                    <Text style={styles.legalNote}>  ·  </Text>
                    <Text accessibilityRole="link" style={styles.legalLink} onPress={() => Linking.openURL(PRIVACY_URL)}>Privacy Policy</Text>
                </View>
            </Animated.View>
          </GestureHandlerRootView>
        </Modal>
    );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
    root: { flex: 1 },
    backdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.6)',
    },
    sheet: {
        position:        'absolute',
        bottom:          0,
        left:            0,
        right:           0,
        backgroundColor: colors.surface1,
        borderTopLeftRadius:  24,
        borderTopRightRadius: 24,
        paddingHorizontal: 24,
        paddingTop:       12,
        borderWidth:      1,
        borderBottomWidth: 0,
        borderColor:      colors.border,
    },
    handle: {
        width:           36,
        height:          4,
        borderRadius:    2,
        backgroundColor: colors.white30,
        alignSelf:       'center',
        marginBottom:    20,
    },

    // ── Header ────────────────────────────────────────────────────────────────
    header: {
        alignItems:   'center',
        gap:          8,
        marginBottom: 24,
    },
    headerText: {
        alignItems: 'center',
    },
    lockBadge: {
        width:          32,
        height:         32,
        justifyContent: 'center',
        alignItems:     'center',
    },
    title: {
        fontSize:   fontSizes.subtitle,
        fontWeight: '700',
        color:      colors.textPrimary,
    },
    subtitle: {
        textAlign: 'center',
        fontSize: fontSizes.body,
        color:    colors.textSecondary,
        marginTop: 2,
    },

    freeWait: {
        textAlign: 'center',
        fontSize:  fontSizes.body,
        color:     colors.accent,
        marginTop: 6,
    },

    // ── Features ──────────────────────────────────────────────────────────────
    features: {
        flexDirection: 'row',
        gap:           16,
        marginBottom:  24,
    },
    featureRow: {
        flex:       1,
        alignItems: 'center',
        gap:        8,
    },
    featureIcon: {
        width:          32,
        height:         32,
        justifyContent: 'center',
        alignItems:     'center',
    },
    featureText: {
        textAlign: 'center',
        fontSize: fontSizes.small,
        color:    colors.textStrong,
    },

    noPlans: {
        fontSize:     fontSizes.small,
        color:        colors.textSecondary,
        textAlign:    'center',
        marginVertical: 20,
    },

    // ── Packages ──────────────────────────────────────────────────────────────
    packages: {
        gap:          10,
        marginBottom: 12,
    },
    // Both plans share one style: a thin cyan outline, no fill. Label (and a note) on the left, price over "per ..." on the right.
    package: {
        borderWidth:       1,
        borderColor:       colors.accent,
        borderRadius:      radius.lg,
        paddingVertical:   14,
        paddingHorizontal: 20,
        flexDirection:     'row',
        justifyContent:    'space-between',
        alignItems:        'center',
        minHeight:         68,
    },
    packageLabel: {
        fontSize:   fontSizes.body,
        fontWeight: '700',
        color:      colors.textPrimary,
    },
    packageNote: {
        fontSize:  fontSizes.caption,
        color:     colors.textSecondary,
        marginTop: 2,
    },
    packagePriceBlock: {
        alignItems: 'flex-end',
    },
    packagePrice: {
        fontSize:   fontSizes.body,
        fontWeight: '700',
        color:      colors.textPrimary,
    },

    // ── Legal ─────────────────────────────────────────────────────────────────
    legalLinks: { flexDirection: 'row', justifyContent: 'center', marginTop: 8 },
    legalLink: { fontSize: fontSizes.micro, color: colors.accent, textDecorationLine: 'underline', lineHeight: 16 },
    legalNote: {
        fontSize:   fontSizes.micro,
        color:      colors.textSecondary,
        textAlign:  'center',
        lineHeight: 16,
    },
});