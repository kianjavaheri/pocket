import { Pause, Play } from 'lucide-react-native';
import { ActivityIndicator, Platform, StyleSheet, Switch, View } from 'react-native';

import { colors, fonts } from '@/theme';
import { Text, Touchable } from '../primitives';

const web = Platform.OS === 'web';

export function PlayButton({ playing, buffering, onPress, label = 'Play', size = 40 }: { playing: boolean; buffering: boolean; onPress: () => void; label?: string; size?: number }) {
  const ic = { size: size * 0.42, color: colors.accentText, fill: colors.accentText };
  return (
    <Touchable onPress={onPress} accessibilityLabel={playing ? 'Pause' : label} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
      {buffering ? <ActivityIndicator size="small" color={colors.accentText} /> : playing ? <Pause {...ic} /> : <Play {...ic} style={{ marginLeft: size * 0.05 }} />}
    </Touchable>
  );
}

/** A small button with words on it. */
export function Chip({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Touchable onPress={onPress} disabled={disabled} style={styles.chip}>
      <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14 }}>{label}</Text>
    </Touchable>
  );
}

export function SnapSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text variant="caption">Snap to bars</Text>
      <Switch value={on} onValueChange={onChange} trackColor={{ true: '#34C759' }} accessibilityLabel="Snap to bars" style={web ? undefined : { transform: [{ scale: 0.8 }] }} />
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { height: web ? 28 : 36, paddingHorizontal: web ? 11 : 14, borderRadius: 18, justifyContent: 'center', backgroundColor: colors.surfaceHigh },
});
