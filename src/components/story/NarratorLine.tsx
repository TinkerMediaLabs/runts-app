import React from 'react';
import { View, TouchableOpacity, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Text } from '@/components/common/AppText';
import Icon from '@/components/common/Icon';
import { colors } from '@/theme/colors';
import { iconSize } from '@/theme/tokens';
import { useStoryNarrators } from '@/hooks/queries/useNarratorStories';
import { narratorLineParts } from '@/lib/narratorLine';

// The narrator line under the author on Story Details and in the expanded player: a stage microphone, then up to two
// narrator names (each opens that narrator's page) and "+N more" when a story has more. Until the narrators load it
// shows the names saved on the story, as plain text, so the line never jumps in later.
export default function NarratorLine({
  storyId, savedNames, onOpenNarrator, textStyle, containerStyle, iconColor = colors.textSecondary,
}: {
  storyId: string | null | undefined;
  savedNames?: string[];
  onOpenNarrator: (narratorId: string) => void;
  textStyle?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  iconColor?: string;
}) {
  const { data: narrators } = useStoryNarrators(storyId);
  const parts = narratorLineParts(narrators, savedNames);
  if (!parts.names.length) return null;

  return (
    <View style={[styles.row, containerStyle]} accessibilityRole="text">
      <Icon name="microphone-stage" size={iconSize.xs} color={iconColor} />
      <Text style={textStyle} numberOfLines={1}>
        {parts.names.map((n, i) => (
          <Text
            key={`${n.id ?? n.name}-${i}`}
            style={textStyle}
            onPress={n.id ? () => onOpenNarrator(n.id as string) : undefined}
            accessibilityRole={n.id ? 'link' : undefined}
            accessibilityLabel={n.id ? `Narrator ${n.name}. Opens narrator page` : undefined}
          >
            {n.name}{i < parts.names.length - 1 ? ', ' : ''}
          </Text>
        ))}
        {parts.more > 0 ? ` +${parts.more} more` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
