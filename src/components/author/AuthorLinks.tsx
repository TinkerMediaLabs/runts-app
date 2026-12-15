import React from 'react';
import { View, Linking, TouchableOpacity, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon, { type IconName } from '@/components/common/Icon';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/tokens';

// The author's links as a row of round line-icon buttons with a thin fading line on each side. Only links the author
// has are shown; nothing renders when there are none. A link typed without "https://" still opens.
const withScheme = (u: string) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? withScheme(v.trim()) : '');

type Props = {
  who?: string;
  website?: string | null; email?: string | null; twitter?: string | null; instagram?: string | null;
  facebook?: string | null; youTube?: string | null; tikTok?: string | null; reddit?: string | null;
  deviantArt?: string | null; filmFreeway?: string | null;
};

// Above this many links the side lines are dropped and the buttons wrap onto a second row.
const MAX_WITH_LINES = 4;

export default function AuthorLinks({ who = 'Author', ...p }: Props) {
  const email = typeof p.email === 'string' ? p.email.trim() : '';
  const all: { key: string; icon: IconName; label: string; url: string }[] = [
    { key: 'website',    icon: 'link',      label: `${who} website`,            url: clean(p.website) },
    { key: 'email',      icon: 'envelope',  label: `Email ${who}`,              url: email ? `mailto:${email}` : '' },
    { key: 'twitter',    icon: 'x-logo',    label: `${who} on X`,               url: clean(p.twitter) },
    { key: 'instagram',  icon: 'instagram', label: `${who} on Instagram`,       url: clean(p.instagram) },
    { key: 'facebook',   icon: 'facebook',  label: `${who} on Facebook`,        url: clean(p.facebook) },
    { key: 'youtube',    icon: 'youtube',   label: `${who} on YouTube`,         url: clean(p.youTube) },
    { key: 'tiktok',     icon: 'tiktok',    label: `${who} on TikTok`,          url: clean(p.tikTok) },
    { key: 'reddit',     icon: 'reddit',    label: `${who} on Reddit`,          url: clean(p.reddit) },
    // No standard glyph for these two, so they use the plain link icon.
    { key: 'deviantart', icon: 'link',      label: `${who} on DeviantArt`,      url: clean(p.deviantArt) },
    { key: 'filmfreeway', icon: 'link',     label: `${who} on FilmFreeway`,     url: clean(p.filmFreeway) },
  ];
  const links = all.filter(l => !!l.url);

  if (links.length === 0) return null;
  const lines = links.length <= MAX_WITH_LINES;

  return (
    <View style={styles.row}>
      {lines ? <LinearGradient colors={['rgba(0,255,255,0)', 'rgba(0,255,255,0.35)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.line} /> : null}
      <View style={styles.buttons}>
        {links.map(l => (
          <TouchableOpacity
            key={l.key}
            onPress={() => Linking.openURL(l.url).catch(() => {})}
            activeOpacity={0.7}
            style={styles.button}
            accessibilityRole="link"
            accessibilityLabel={l.label}
          >
            <Icon name={l.icon} size={22} color={colors.accent} />
          </TouchableOpacity>
        ))}
      </View>
      {lines ? <LinearGradient colors={['rgba(0,255,255,0.35)', 'rgba(0,255,255,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.line} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 22 },
  line: { flex: 1, height: 1, marginHorizontal: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, flexShrink: 1 },
  button: {
    width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,255,255,0.10)', borderWidth: 1, borderColor: 'rgba(0,255,255,0.28)',
  },
});
