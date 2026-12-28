import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { interpolateColor, type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { colors, fonts } from '@/theme';
import { haptic } from './primitives';

/** A song on the phone: `listen` is the cover and the controls, `details` (called Review) is for working on it: notes, versions, stems… */
export type SongView = 'listen' | 'details';

const VIEWS: { id: SongView; label: string }[] = [
  { id: 'listen', label: 'Listen' },
  { id: 'details', label: 'Review' },
];
const W = 76;

/** At the top of both. `at` (0 Listen, 1 Review): how far the switch has got, so the highlight moves with the views. */
export function ViewSwitch({ view, at, onChange }: { view: SongView; at?: SharedValue<number>; onChange: (view: SongView) => void }) {
  const still = useSharedValue(view === 'listen' ? 0 : 1);
  const x = at ?? still;
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() * W }] }));
  return (
    <View accessibilityRole="tablist" style={styles.box}>
      <Animated.View pointerEvents="none" style={[styles.thumb, thumb]} />
      {VIEWS.map((v) => (
        <Pressable
          key={v.id}
          accessibilityRole="tab"
          accessibilityState={{ selected: v.id === view }}
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => {
            if (v.id === view) return;
            haptic();
            onChange(v.id);
          }}
          style={styles.item}>
          <Label text={v.label} mine={v.id === 'listen' ? 0 : 1} at={x} />
        </Pressable>
      ))}
    </View>
  );
}

/** Turns dark as the highlight comes under it. */
function Label({ text, mine, at }: { text: string; mine: 0 | 1; at: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ color: interpolateColor(Math.abs(at.get() - mine), [0, 0.7], [colors.accentText, colors.textDim]) }));
  return <Animated.Text style={[{ fontFamily: fonts.semibold, fontSize: 13, letterSpacing: -0.1 }, style]}>{text}</Animated.Text>;
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', height: 32, borderRadius: 16, padding: 2, backgroundColor: Platform.OS === 'web' ? colors.surfaceHigh : colors.surface },
  thumb: { position: 'absolute', top: 2, left: 2, width: W, height: 28, borderRadius: 14, backgroundColor: colors.text },
  item: { width: W, height: 28, alignItems: 'center', justifyContent: 'center' },
});
