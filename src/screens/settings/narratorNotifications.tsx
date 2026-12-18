import React from 'react';
import { View, FlatList, ActivityIndicator, Switch, StyleSheet } from 'react-native';
import { Text } from '@/components/common/AppText';

import Screen from '@/components/common/Screen';
import MenuHeader from '../../components/common/MenuHeader';
import EmptyState from '../../components/common/EmptyState';
import { useFollowedNarrators, useIsFollowingNarrator, useSetNarratorNotify } from '../../hooks/queries/useNarratorFollowing';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import Icon from '@/components/common/Icon';

// Reads the follow state seeded by the list (no extra request) so the switch updates instantly when toggled.
const NarratorRow = ({ narrator, followRecord }: { narrator: any; followRecord: any }) => {
    const { data: state } = useIsFollowingNarrator(narrator.id);
    const { mutate: setNotify } = useSetNarratorNotify();
    const on = state ? state.notify !== false : followRecord?.notify !== false;
    const recordId = state?.recordId ?? followRecord?.id;
    return (
        <View style={styles.row}>
            <Text style={styles.name} numberOfLines={1}>{narrator.name ?? 'Narrator'}</Text>
            <Switch
                value={on}
                onValueChange={(v) => { if (recordId) setNotify({ recordId, narratorId: narrator.id, notify: v }); }}
                trackColor={{ false: colors.border, true: colors.accent }}
                accessibilityLabel={`Notifications for ${narrator.name ?? 'narrator'}`}
            />
        </View>
    );
};

// One switch per followed narrator. Pages of 20 so the list stays light however many narrators are followed.
const NarratorNotificationsScreen = ({ navigation }: any) => {
    const { data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useFollowedNarrators();
    const items: any[] = ((data as any)?.pages ?? []).flatMap((p: any) => p.items ?? []);

    return (
        <Screen gradient>
            <View style={{ flex: 1 }}>
                <MenuHeader title="Narrator notifications" navigation={navigation} />
                {isLoading ? (
                    <View style={styles.center}><ActivityIndicator color={colors.accent} /></View>
                ) : (
                    <FlatList
                        data={items}
                        keyExtractor={(item: any) => item.narrator.id}
                        contentContainerStyle={{ paddingBottom: 100 }}
                        onEndReached={() => { if (hasNextPage && !isFetchingNextPage) fetchNextPage(); }}
                        onEndReachedThreshold={0.5}
                        ListHeaderComponent={items.length ? (
                            <Text style={styles.intro}>
                                Get a note when a narrator you follow has a new story.
                            </Text>
                        ) : undefined}
                        renderItem={({ item }: any) => <NarratorRow narrator={item.narrator} followRecord={item.followRecord} />}
                        ListFooterComponent={isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={{ margin: 16 }} /> : undefined}
                        ListEmptyComponent={
                            <EmptyState
                                icon={<Icon name="microphone" size={40} color={colors.textTertiary} />}
                                title="No followed narrators yet"
                                body="Follow a narrator from their page and they will show up here, with a switch for their notifications."
                            />
                        }
                    />
                )}
            </View>
        </Screen>
    );
};

const styles = StyleSheet.create({
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    intro: { color: colors.textSecondary, fontSize: fontSizes.small, paddingHorizontal: 20, paddingVertical: 14 },
    row: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 20, paddingVertical: 10, minHeight: 56,
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
    },
    name: { color: colors.textPrimary, fontSize: fontSizes.body, flex: 1, marginRight: 12 },
});

export default NarratorNotificationsScreen;
