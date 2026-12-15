import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, TouchableWithoutFeedback, View, Dimensions } from 'react-native';
import { Text } from '@/components/common/AppText';

import Icon from '@/components/common/Icon';
import { LinearGradient } from 'expo-linear-gradient';
import useTopInset from '../../hooks/useTopInset';

import useStyles from '../../theme/styles';
import useTypography from '../../theme/typography';
import { colors } from '../../theme/colors';
import { spacing } from '../../theme/spacing';
import { layout } from '../../theme/tokens';

import Screen from '@/components/common/Screen';
import { useRequireAccount } from '../../hooks/useRequireAccount';
import Reveal from '../../components/common/Reveal';
import { SkeletonCarousel, SkeletonTileRow, SkeletonPickCard, SkeletonContinueCard } from '../../components/common/Skeleton';

import HomeSectionView from '../../components/home/HomeSectionView';
import { useHomeLayout } from '../../hooks/queries/useHomeLayout';
import NewGenreNudge, { useNewGenreNudge } from '../../components/home/NewGenreNudge';

const HomeScreen = ({ navigation }: any) => {

        const styles = useStyles();
        const requireAccount = useRequireAccount();
    const typo = useTypography();



    const topInset = useTopInset();
    const { sections, isLoading } = useHomeLayout();
    const nudge = useNewGenreNudge();
    const [nudgeHidden, setNudgeHidden] = useState(false);
    const [headerBottom, setHeaderBottom] = useState(0);

    // Sections appear strictly top to bottom: one is shown once every section above it has settled.
    const [settled, setSettled] = useState<Record<string, true>>({});
    const markSettled = useCallback((id: string) => setSettled(s => (s[id] ? s : { ...s, [id]: true })), []);
    const firstUnsettled = sections.findIndex(s => !settled[s.id]);
    const lastVisible = firstUnsettled === -1 ? sections.length : firstUnsettled;
    // A placeholder sits right under what is already showing while the next section loads (and fills the screen
    // while the layout itself loads), so the page never looks empty or stuck.
    const topLoading = isLoading || !nudge.decided;
    const waitingOn = sections[Math.max(firstUnsettled, 0)]?.type;

    const welcomeText = [
        "Discover a new world",
        "Relax. Have a listen",
        "Greetings, Traveler",
        "Enjoy your storytime",
        "Jump into the rabbit hole",
        "Let the story begin",
        "Find your next escape",
        "Drift into a new tale",
        "Step beyond the page",
        "Step 1: Press play.",
        "Leave here for a while",
    ];

    const [text, setText] = useState('');

    useEffect(() => {
        const getRandomInt = (max: number) => Math.floor(Math.random() * max);
        setText(welcomeText[getRandomInt(welcomeText.length)]);
    }, []);

    return (
        <Screen>
            <LinearGradient
                colors={['#000', '#0f1112', '#000']}
                style={{ flex: 1, minHeight: Dimensions.get('window').height }}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
            >
                <ScrollView
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ flexGrow: 1 }}
                >
                    {/* Header */}
                    <Reveal index={0}>
                    <View onLayout={e => setHeaderBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)} style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        marginTop: topInset + layout.screenTopGap,
                        marginBottom: layout.screenTopGap + 6,
                        marginHorizontal: spacing.margin,
                    }}>
                        <Text style={[{ color: colors.text }, typo.h1]}>
                            {text}
                        </Text>
                        <TouchableWithoutFeedback hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }} onPress={() => requireAccount('see your profile', () => navigation.navigate('UserScreen'), { kind: 'profile' })} accessibilityRole="button" accessibilityLabel="Your account">
                            <View style={{ paddingLeft: 30, justifyContent: 'center' }}>
                                <Icon name="user" size={24} color={colors.textPrimary} />
                            </View>
                        </TouchableWithoutFeedback>
                    </View>
                    </Reveal>

                    {!topLoading && sections.map((section, i) => (
                        <HomeSectionView key={section.id} section={section} index={i} visible={i <= lastVisible} onSettled={markSettled} />
                    ))}

                    {(topLoading || firstUnsettled !== -1) && (
                        <View>
                            {waitingOn === 'forYou' ? <SkeletonCarousel />
                                : waitingOn === 'pickOfDay' ? <SkeletonPickCard />
                                : waitingOn === 'continueListening' ? <SkeletonContinueCard />
                                : <SkeletonTileRow />}
                            {firstUnsettled <= 0 ? <SkeletonTileRow titleWidth={120} /> : null}
                        </View>
                    )}

                    <View style={{ height: 300 }} />
                </ScrollView>

                {/* Floats over the content, so it never moves the sections */}
                {!nudgeHidden && nudge.names.length > 0 && headerBottom > 0 && (
                    <NewGenreNudge names={nudge.names} ids={nudge.ids} userId={nudge.userId} top={headerBottom - 4} onDismiss={() => setNudgeHidden(true)} />
                )}
            </LinearGradient>
        </Screen>
    );
};

export default HomeScreen;