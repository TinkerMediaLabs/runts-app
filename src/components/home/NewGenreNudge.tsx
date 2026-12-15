import React, { useEffect, useState } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from '@/components/common/AppText';
import Icon from '@/components/common/Icon';

import { useApp } from '@/context/AppContext';
import { usePrimaryTags } from '../../hooks/queries/useTags';
import { findNewGenres, markGenresSeen } from '../../lib/genreNudge';
import { colors } from '@/theme/colors';
import { fontSizes } from '@/theme/tokens';
import { radius } from '@/theme/tokens';
import { iconSize } from '@/theme/tokens';
import { TILE_BG } from '@/theme/tileColors';

// "New genre" chip on Home. It checks once per visit; if a genre was added since the listener
// last looked, it says so and offers the edit-genres screen. It only decides while the sections below are
// still waiting (see `onDecided`), so it never pushes already-visible lists down.
export function useNewGenreNudge() {
  const { userId } = useApp();
  const { data: tags, isError } = usePrimaryTags();
  const [state, setState] = useState<{ decided: boolean; names: string[]; ids: string[] }>({ decided: false, names: [], ids: [] });

  useEffect(() => {
    if (state.decided) return;
    if (!userId) { setState(s => ({ ...s, decided: true })); return; }
    let cancelled = false;
    const timeout = setTimeout(() => { if (!cancelled) setState(s => (s.decided ? s : { ...s, decided: true })); }, 1500);
    if (tags || isError) {
      const genres = (tags ?? []).filter((t: any) => !t.isErotic);
      findNewGenres(userId, genres.map((g: any) => g.id)).then(ids => {
        if (cancelled) return;
        setState({ decided: true, ids, names: ids.map(id => genres.find((g: any) => g.id === id)?.name).filter(Boolean) as string[] });
      });
    }
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [tags, isError, userId, state.decided]);

  return { ...state, userId };
}

// A compact floating chip: it sits over the content instead of in the page flow, so showing or dismissing it never
// moves the sections below. `top` is where the chip's top edge goes (just under the Home greeting).
const NewGenreNudge = ({ names, ids, userId, onDismiss, top }: { names: string[]; ids: string[]; userId: string | null; onDismiss: () => void; top: number }) => {
  const navigation = useNavigation<any>();
  if (!names.length) return null;
  const label = names.length === 1 ? `New genre: ${names[0]}` : `${names.length} new genres`;
  const dismiss = () => { if (userId) markGenresSeen(userId, ids); onDismiss(); };
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top }]}>
      <View style={styles.chip}>
        <TouchableOpacity
          style={styles.main}
          activeOpacity={0.8}
          onPress={() => { dismiss(); navigation.navigate('EditGenresScreen'); }}
          accessibilityRole="button"
          accessibilityLabel={`${label}. Choose your genres`}
        >
          <Icon name="sparkles" size={iconSize.xs} color={colors.accent} weight="fill" />
          <Text style={styles.label} numberOfLines={1}>{label}</Text>
          <Text style={styles.cta}>Add it</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.close}
          onPress={dismiss}
          hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
        >
          <Icon name="close" size={iconSize.xs} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
};

export default NewGenreNudge;

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 20, elevation: 20 },
  chip: {
    flexDirection: 'row', alignItems: 'center', maxWidth: '88%',
    paddingLeft: 12, paddingRight: 8, paddingVertical: 6, borderRadius: radius.pill,
    backgroundColor: TILE_BG, borderWidth: 1, borderColor: colors.accent,
    shadowColor: colors.surface0, shadowOpacity: 0.5, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 8,
  },
  main: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  label: { color: colors.textPrimary, fontSize: fontSizes.small, fontWeight: '600', flexShrink: 1 },
  cta: { color: colors.accent, fontSize: fontSizes.small, fontWeight: '700' },
  close: { paddingLeft: 10, paddingVertical: 2 },
});
