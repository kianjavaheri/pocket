import { type ReactNode, useContext } from 'react';
import { Platform, View } from 'react-native';

import { colors, fonts } from '@/theme';
import { OnColor, SHADE, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const HEIGHT = web ? 26 : 30;

/** Pill used for tags and small inline actions. `iconOnly` renders a circle (label becomes the a11y label). */
export function Chip({
  label,
  dot,
  icon,
  iconOnly,
  active,
  onPress,
  onLongPress,
}: {
  label: string;
  dot?: string;
  icon?: ReactNode;
  iconOnly?: boolean;
  active?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}) {
  const onColor = useContext(OnColor);
  return (
    <Touchable onPress={onPress} onLongPress={onLongPress} haptics accessibilityLabel={label}>
      <View
        style={{
          height: HEIGHT,
          minWidth: HEIGHT,
          borderRadius: HEIGHT / 2,
          paddingHorizontal: iconOnly ? 0 : web ? 10 : 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          backgroundColor: active ? colors.surfaceHigh : onColor ? SHADE : colors.surface,
          borderWidth: 1,
          borderColor: active ? '#3A3A3F' : 'transparent',
        }}>
        {dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} /> : null}
        {icon}
        {iconOnly ? null : <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 13, color: active || onColor ? colors.text : '#B9B7B1' }}>{label}</Text>}
      </View>
    </Touchable>
  );
}
