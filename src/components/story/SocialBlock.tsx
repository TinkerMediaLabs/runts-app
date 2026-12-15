import {
    View,
    Dimensions,
    Linking,
    Image,
    TouchableOpacity,
} from 'react-native';
import { radius } from '@/theme/tokens';

const SocialLink = ({ label, url, source, size, round }: { label: string; url: string; source: any; size: number; round?: boolean }) => (
    <TouchableOpacity
        onPress={() => Linking.openURL(url).catch(() => {})}
        activeOpacity={0.7}
        accessibilityRole="link"
        accessibilityLabel={label}
        hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
        style={{ marginRight: 6, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
        <Image
            accessible={false}
            style={{ height: size, width: size, ...(round ? { borderRadius: radius.lg, overflow: 'hidden' as const } : null) }}
            source={source}
        />
    </TouchableOpacity>
);

// Links typed without "https://" still open.
const withScheme = (u: string) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? withScheme(v.trim()) : '');

const SocialBlock = (props: any) => {
    const tikTok = clean(props.tikTok), website = clean(props.website), instagram = clean(props.instagram);
    const reddit = clean(props.reddit), deviantArt = clean(props.deviantArt), facebook = clean(props.facebook);
    const youTube = clean(props.youTube), twitter = clean(props.twitter), filmFreeway = clean(props.filmFreeway);
    const email = typeof props.email === 'string' ? props.email.trim() : '';
    const label = props.who ?? 'Author';
    if (![tikTok, website, instagram, reddit, deviantArt, facebook, youTube, twitter, filmFreeway, email].some(Boolean)) return null;
    return (
        <View style={{width: Dimensions.get('window').width - 80, flexDirection: 'row', alignItems: 'center', marginVertical: 10, flexWrap: 'wrap', justifyContent: 'center'}}>
            {facebook ? (
                <SocialLink label={`${label} on Facebook`} url={facebook} source={require('../../../assets/social/facebook.png')} size={50} />
            ) : null}
            {deviantArt ? (
                <SocialLink label={`${label} on DeviantArt`} url={deviantArt} source={require('../../../assets/social/deviantart.png')} size={40} />
            ) : null}
            {instagram ? (
                <SocialLink label={`${label} on Instagram`} url={instagram} source={require('../../../assets/social/instagram.png')} size={40} />
            ) : null}
            {youTube ? (
                <SocialLink label={`${label} on YouTube`} url={youTube} source={require('../../../assets/social/youtube.png')} size={35} />
            ) : null}
            {tikTok ? (
                <SocialLink label={`${label} on TikTok`} url={tikTok} source={require('../../../assets/social/tiktok.png')} size={34} round />
            ) : null}
            {reddit ? (
                <SocialLink label={`${label} on Reddit`} url={reddit} source={require('../../../assets/social/reddit.png')} size={34} round />
            ) : null}
            {website ? (
                <SocialLink label={`${label} website`} url={website} source={require('../../../assets/social/website.png')} size={36} round />
            ) : null}
            {twitter ? (
                <SocialLink label={`${label} on X`} url={twitter} source={require('../../../assets/social/twitter.png')} size={36} round />
            ) : null}
            {filmFreeway ? (
                <SocialLink label={`${label} on FilmFreeway`} url={filmFreeway} source={require('../../../assets/social/filmfreeway.jpeg')} size={36} round />
            ) : null}
            {email ? (
                <SocialLink label={`Email ${label.toLowerCase()}`} url={'mailto:' + email} source={require('../../../assets/social/email.png')} size={36} />
            ) : null}
        </View>
    );
};

export default SocialBlock;
