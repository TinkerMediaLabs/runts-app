import React, { useEffect, useRef, useCallback } from 'react';
import { View, TouchableWithoutFeedback, TouchableOpacity, ScrollView, Modal, Dimensions, Animated, StyleSheet, type ScrollViewInstance } from 'react-native';
import { Text } from '@/components/common/AppText';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';

// Flip to true to show the Popularity and Date chips again once they filter the list.
const SHOW_UNBUILT_FILTERS = false;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type LengthFilter = 'Any Length' | '< 10 min' | '10 - 30 min' | '30 - 60 min' | '60+ min';

export type LetterBrowserProps = {
    selectedLetter:       string;
    selectedIndex:        number;
    onLetterSelect:       (letter: string, index: number) => void;
    lengthFilter:         LengthFilter;
    onLengthFilterChange: (label: LengthFilter, start: number, end: number) => void;
    lengthModalVisible:   boolean;
    onLengthModalOpen:    () => void;
    onLengthModalClose:   () => void;
    compact?:             boolean;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'.split('').map((letter, i) => ({
    index: i,
    letter,
}));

export const LENGTH_OPTIONS: { label: LengthFilter; start: number; end: number }[] = [
    { label: 'Any Length',  start: 0,       end: 5400000 },
    { label: '< 10 min',    start: 0,       end: 600000  },
    { label: '10 - 30 min', start: 600000,  end: 1800000 },
    { label: '30 - 60 min', start: 1800000, end: 3600000 },
    { label: '60+ min',     start: 3600000, end: 5400000 },
];

const CELL_WIDTH      = 44;
const ROW_HEIGHT      = 56;
const SELECTED_SIZE   = 24;
const UNSELECTED_SIZE = 14;
const { width } = Dimensions.get('window');

// ---------------------------------------------------------------------------
// LetterItem — completely unchanged from original
// ---------------------------------------------------------------------------

type LetterItemProps = {
    letter:        string;
    index:         number;
    selectedIndex: number;
    onPress:       () => void;
};

const LetterItem = React.memo(({ letter, index, selectedIndex, onPress }: LetterItemProps) => {
    const anim = useRef(new Animated.Value(index === 0 ? 1 : 0)).current;

    useEffect(() => {
        const distance = Math.abs(index - selectedIndex);
        const target   = distance === 0 ? 1 : distance === 1 ? 0.5 : 0;
        Animated.spring(anim, {
            toValue:         target,
            damping:         16,
            stiffness:       200,
            useNativeDriver: false,
        }).start();
    }, [selectedIndex]);

    const fontSize = anim.interpolate({
        inputRange:  [0, 1],
        outputRange: [UNSELECTED_SIZE, SELECTED_SIZE],
    });

    const color = anim.interpolate({
        inputRange:  [0, 1],
        outputRange: [colors.textSecondary, colors.accent],
    });

    return (
        <TouchableWithoutFeedback
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={`Letter ${letter.toUpperCase()}`}
            accessibilityState={{ selected: index === selectedIndex }}
        >
            <View style={styles.letterCell}>
                <Animated.Text style={{
                    fontSize,
                    color,
                    fontWeight:    index === selectedIndex ? '700' : '400',
                    textTransform: 'uppercase',
                }}>
                    {letter}
                </Animated.Text>
                <View style={[styles.dot, { opacity: index === selectedIndex ? 1 : 0 }]} />
            </View>
        </TouchableWithoutFeedback>
    );
});

// ---------------------------------------------------------------------------
// LetterBrowser
// ---------------------------------------------------------------------------

const LetterBrowser = ({
    selectedLetter,
    selectedIndex,
    onLetterSelect,
    lengthFilter,
    onLengthFilterChange,
    lengthModalVisible,
    onLengthModalOpen,
    onLengthModalClose,
    compact = false,
}: LetterBrowserProps) => {

    const scrollRef = useRef<ScrollViewInstance>(null);

    const handleLetterPress = useCallback((letter: string, index: number) => {
        onLetterSelect(letter, index);
        const cellCentre = 20 + index * CELL_WIDTH + CELL_WIDTH / 2;
        const targetX    = cellCentre - width / 2;
        scrollRef.current?.scrollTo({ x: Math.max(0, targetX), animated: true });
    }, [onLetterSelect]);

    return (
        <View>

            {/* ── Length modal ── */}
            <Modal
                animationType="fade"
                transparent
                visible={lengthModalVisible}
                onRequestClose={onLengthModalClose}
            >
                <TouchableWithoutFeedback onPress={onLengthModalClose} accessibilityRole="button" accessibilityLabel="Close story length options">
                    <View style={styles.modalBackdrop}>
                        <TouchableWithoutFeedback accessibilityRole="none">
                            <View style={styles.modalCard} accessibilityViewIsModal>
                                <Text style={styles.modalTitle}>Story Length</Text>
                                {LENGTH_OPTIONS.map(({ label, start, end }) => {
                                    const active = lengthFilter === label;
                                    return (
                                        <TouchableOpacity
                                            key={label}
                                            activeOpacity={0.7}
                                            onPress={() => onLengthFilterChange(label, start, end)}
                                            style={[styles.modalOption, active && styles.modalOptionActive]}
                                            accessibilityRole="radio"
                                            accessibilityLabel={label}
                                            accessibilityState={{ checked: active }}
                                        >
                                            <Text style={[styles.modalOptionText, active && styles.modalOptionTextActive]}>
                                                {label}
                                            </Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        </TouchableWithoutFeedback>
                    </View>
                </TouchableWithoutFeedback>
            </Modal>

            {/* ── Alphabet row — conditionally rendered, LayoutAnimation handles transition ── */}
            {!compact && (
                <View style={{ height: ROW_HEIGHT }}>
                    <ScrollView
                        ref={scrollRef}
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ height: ROW_HEIGHT }}
                        contentContainerStyle={styles.alphabetContent}
                    >
                        {ALPHABET.map(({ index, letter }) => (
                            <LetterItem
                                key={letter}
                                letter={letter}
                                index={index}
                                selectedIndex={selectedIndex}
                                onPress={() => handleLetterPress(letter, index)}
                            />
                        ))}
                    </ScrollView>
                </View>
            )}

            {/* ── Filter chips — margins tighten in compact mode ── */}
            <View style={{
                marginTop:    compact ? 6  : 20,
                marginBottom: compact ? 4  : 10,
            }}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chipsContent}
                >
                    <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={onLengthModalOpen}
                        style={[styles.chip, lengthFilter !== 'Any Length' && styles.chipActive]}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={`Story length: ${lengthFilter}`}
                        accessibilityHint="Opens length options"
                        accessibilityActions={lengthFilter !== 'Any Length' ? [{ name: 'clear', label: 'Clear length filter' }] : undefined}
                        onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'clear') onLengthFilterChange('Any Length', 0, 5400000); }}
                    >
                        <Text style={[styles.chipText, lengthFilter !== 'Any Length' && styles.chipTextActive]}>
                            {lengthFilter}
                        </Text>
                        {lengthFilter !== 'Any Length' && (
                            <TouchableOpacity
                                accessible={false}
                                onPress={() => onLengthFilterChange('Any Length', 0, 5400000)}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                                <Text style={styles.chipX}>  ×</Text>
                            </TouchableOpacity>
                        )}
                    </TouchableOpacity>

                    {/* Not built yet: they look like filters but do nothing, so they stay hidden until they work. */}
                    {SHOW_UNBUILT_FILTERS && (
                        <>
                            <TouchableOpacity activeOpacity={0.75} style={styles.chip} accessibilityRole="button" accessibilityState={{ disabled: true }}>
                                <Text style={styles.chipText}>Any Popularity</Text>
                            </TouchableOpacity>

                            <TouchableOpacity activeOpacity={0.75} style={styles.chip} accessibilityRole="button" accessibilityState={{ disabled: true }}>
                                <Text style={styles.chipText}>Any Date</Text>
                            </TouchableOpacity>
                        </>
                    )}
                </ScrollView>
            </View>

        </View>
    );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({

    alphabetContent: {
        paddingHorizontal: 20,
        paddingRight:      40,
    },
    letterCell: {
        width:          CELL_WIDTH,
        height:         ROW_HEIGHT,
        justifyContent: 'flex-end',
        alignItems:     'center',
        paddingBottom:  6,
    },
    dot: {
        width:           4,
        height:          4,
        borderRadius:    2,
        backgroundColor: colors.accent,
        marginTop:       4,
    },

    chipsContent: {
        paddingHorizontal: 20,
        paddingRight:      40,
        alignItems:        'center',
    },
    chip: {
        flexDirection:     'row',
        alignItems:        'center',
        paddingVertical:   5,
        paddingHorizontal: 12,
        marginHorizontal:  4,
        borderRadius:      radius.xl,
        backgroundColor:   colors.surface3,
        borderWidth:       1,
        borderColor:       colors.border,
    },
    chipActive: {
        backgroundColor: 'rgba(0,255,255,0.12)',
        borderColor:     colors.accent,
    },
    chipText: {
        color:    colors.grayAA,
        fontSize: fontSizes.small,
    },
    chipTextActive: {
        color: colors.accent,
    },
    chipX: {
        color:    colors.accent,
        fontSize: fontSizes.body,
    },

    modalBackdrop: {
        flex:            1,
        justifyContent:  'center',
        alignItems:      'center',
        backgroundColor: 'rgba(0,0,0,0.75)',
    },
    modalCard: {
        borderRadius:      radius.xl,
        backgroundColor:   colors.surface1,
        paddingVertical:   28,
        paddingHorizontal: 20,
        width:             width * 0.8,
        alignItems:        'center',
        borderWidth:       1,
        borderColor:       colors.border,
    },
    modalTitle: {
        fontWeight:    '700',
        fontSize:      fontSizes.subtitle,
        color:         colors.textPrimary,
        marginBottom:  20,
        letterSpacing: 0.5,
    },
    modalOption: {
        marginVertical:  5,
        alignItems:      'center',
        borderRadius:    radius.md,
        backgroundColor: colors.surface2,
        width:           width * 0.65,
        paddingVertical: 13,
        borderWidth:     1,
        borderColor:     colors.border,
    },
    modalOptionActive: {
        backgroundColor: 'rgba(0,255,255,0.12)',
        borderColor:     colors.accent,
    },
    modalOptionText: {
        fontWeight: '500',
        fontSize:   fontSizes.body,
        color:      colors.grayCC,
    },
    modalOptionTextActive: {
        color:      colors.accent,
        fontWeight: '700',
    },
});

export default LetterBrowser;