import React, { useState } from 'react';
import { StyleSheet, Dimensions, TouchableOpacity, View, FlatList, ImageBackground } from 'react-native';
import { Text } from '@/components/common/AppText';

import { LinearGradient } from 'expo-linear-gradient';

import useStyles from '../../theme/styles';
import useTypography from '../../theme/typography';

import { Analytics } from '@/lib/analytics';

import { useStoryImage } from '../../hooks/queries/useStoryImage';

import { CachedImageBackground } from '../common/CachedImage';
import { colors } from '@/theme/colors';
import { genreTileHeight } from '@/lib/genreTile';
import { radius } from '@/theme/tokens';
import FollowBadge from '../common/FollowBadge';
import { useIsTagFollowed } from '../../hooks/queries/useTagFollowing';
const { width } = Dimensions.get('window');
const TILE_HEIGHT = genreTileHeight(width);

// One scrim for every genre tile: 65% black across the bottom third, fading to clear at the top.
const TILE_SCRIM = ['#000000a5', '#000000a5', 'transparent'] as const;
const TILE_SCRIM_AT = [0.0, 0.33, 1.0] as const;
// The erotica picture is the most saturated of the set, so it reads brighter under the same scrim.
const EROTIC_EXTRA_DIM = 'rgba(0,0,0,0.22)';

// ---------------------------------------------------------------------------
// Local tile images — keyed by tileImageUri value stored in DynamoDB
// ---------------------------------------------------------------------------

export const localAssets: Record<string, any> = {
    fanfiction:     require('../../../assets/images/genres/fanfictionTileImage.jpg'),
    sciencefiction: require('../../../assets/images/genres/scienceFictionTileImage.jpg'),
    dystopian:      require('../../../assets/images/genres/dystopianTileImage.png'),
    fantasy:        require('../../../assets/images/genres/fantasyTileImage.png'),
};

// ---------------------------------------------------------------------------
// Genre tile item
// ---------------------------------------------------------------------------

const Item = ({ name, id, tileImageUri, navigation }: any) => {
    const typo = useTypography();
    const styles = useStyles();

    const bgSource = tileImageUri && localAssets[tileImageUri]
        ? localAssets[tileImageUri]
        : null;

    // Resolve S3 path when no local asset matches
    const { data: resolvedUri } = useStoryImage(
        !bgSource && tileImageUri ? tileImageUri : null
    );
    const remoteSource = resolvedUri ? { uri: resolvedUri } : null;
    const imageSource  = bgSource ?? remoteSource;
    const followed = useIsTagFollowed(id);

    return (
        <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
                Analytics.genreTapped(id, name);
                navigation.navigate('TagHomeScreen', { id, name });
            }}
            style={styles_local.tileWrapper}
            accessibilityRole="button"
            accessibilityLabel={followed ? `Genre ${name}, following` : `Genre ${name}`}
        >
            {followed ? <FollowBadge style={{ zIndex: 2 }} /> : null}
            {imageSource ? (
                <CachedImageBackground
                    source={imageSource}
                    style={styles_local.tileImage}
                    imageStyle={{ borderRadius: radius.lg }}
                >
                    <LinearGradient
                        colors={TILE_SCRIM}
                        locations={TILE_SCRIM_AT}
                        start={{ x: 0, y: 1 }}
                        end={{ x: 0, y: 0 }}
                        style={styles_local.tileGradient}
                    >
                        <Text style={[typo.genreTile, { marginBottom: 10 }]}>
                            {name}
                        </Text>
                    </LinearGradient>
                </CachedImageBackground>
            ) : (
                // Fallback for genres without a tile image
                <View style={[styles_local.tileImage, styles_local.tileFallback]}>
                    <Text style={[typo.genreTile, { marginBottom: 10 }]}>
                        {name}
                    </Text>
                </View>
            )}
        </TouchableOpacity>
    );
};

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

const GenreTilesList = ({ primaryTags, navigation, eroticEnabled }: any) => {

    const typo = useTypography();

    const renderItem = ({ item }: any) => (
        <Item
            id={item.id}
            name={item.name}
            tileImageUri={item.tileImageUri}
            navigation={navigation}
        />
    );

    return (
        <View style={{ backgroundColor: 'transparent' }}>
            <FlatList
                data={primaryTags}
                renderItem={renderItem}
                keyExtractor={item => item.id}
                scrollEnabled={false}
                showsVerticalScrollIndicator={false}
                initialNumToRender={primaryTags?.length ?? 4}
                contentContainerStyle={{ paddingBottom: 0 }}
                ListHeaderComponent={() => (
                    <View style={{ marginTop: 20 }}>
                        <Text style={[typo.title, { marginBottom: 10 }]}>
                            Genres
                        </Text>
                    </View>
                )}
                ListFooterComponent={() => {
                    const typo = useTypography();

                    return (
                            <View>
                                {eroticEnabled && (
                                    <TouchableOpacity
                                        activeOpacity={0.85}
                                        onPress={() => navigation.navigate('EroticHome')}
                                        accessibilityRole="button"
                                        accessibilityLabel="Genre Erotica"
                                        style={styles_local.tileWrapper}
                                    >
                                            <ImageBackground
                                                source={require('../../../assets/images/genres/eroticTile.jpg')}
                                                style={styles_local.tileImage}
                                                imageStyle={{ borderRadius: radius.lg }}
                                            >
                                                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: EROTIC_EXTRA_DIM, borderRadius: radius.lg }]} />
                                                <LinearGradient
                                                    colors={TILE_SCRIM}
                                                    locations={TILE_SCRIM_AT}
                                                    start={{ x: 0, y: 1 }}
                                                    end={{ x: 0, y: 0 }}
                                                    style={styles_local.tileGradient}
                                                >
                                                    <Text style={[typo.genreTile, { marginBottom: 10 }]}>
                                                        Erotica
                                                    </Text>
                                                </LinearGradient>
                                            </ImageBackground>
                                    
                                    </TouchableOpacity>
                                )}
                            </View>
                    
                    )}
                }  
            />
        </View>
    );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles_local = StyleSheet.create({
    tileWrapper: {
        marginVertical: 10,
        width: width - 40,
        alignSelf: 'center',
        borderRadius: radius.lg,
        overflow: 'hidden',
    },
    tileImage: {
        width: '100%',
        height: TILE_HEIGHT,
        borderRadius: radius.lg,
        justifyContent: 'flex-end',
    },
    tileGradient: {
        width: '100%',
        height: '100%',
        borderRadius: radius.lg,
        justifyContent: 'flex-end',
        paddingHorizontal: 16,
    },
    tileFallback: {
        backgroundColor: colors.surface2,
        justifyContent: 'flex-end',
        paddingHorizontal: 16,
        paddingBottom: 10,
    },
});

export default GenreTilesList;