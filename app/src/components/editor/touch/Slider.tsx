import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic, Text } from '@/components/primitives';
import { colors, fonts } from '@/theme';

const THUMB = 26;

/** A slider for a finger: the whole row is where you can touch it. `rest`: the value it catches on, and where the bar starts. */
export function Slider({
  label,
  value,
  text,
  min,
  max,
  rest,
  onChange,
  onDone,
  bare,
}: {
  label: string;
  value: number;
  /** The value, written out. */
  text: string;
  min: number;
  max: number;
  rest: number;
  onChange: (v: number) => void;
  onDone?: () => void;
  /** Only the bar: what it's for and where it is stand elsewhere. */
  bare?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const room = Math.max(1, width - THUMB);
  const spot = (v: number) => (max > min ? ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * room : 0);

  const move = (x: number) => {
    let v = min + (Math.max(0, Math.min(room, x - THUMB / 2)) / room) * (max - min);
    if (Math.abs(spot(v) - spot(rest)) < 7) v = rest;
    if (v === value) return;
    if (v === rest) haptic();
    onChange(v);
  };
  const pan = usePanGesture({
    minDistance: 0,
    shouldCancelWhenOutside: false,
    onActivate: (e) => {
      'worklet';
      scheduleOnRN(move, e.x);
    },
    onUpdate: (e) => {
      'worklet';
      scheduleOnRN(move, e.x);
    },
    onFinalize: () => {
      'worklet';
      if (onDone) scheduleOnRN(onDone);
    },
  });
  const [a, b] = [spot(rest), spot(value)].sort((x, y) => x - y) as [number, number];
  return (
    <View style={styles.row}>
      {bare ? null : <Text style={styles.label}>{label}</Text>}
      <GestureDetector gesture={pan}>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ text }}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          style={styles.touch}>
          <View style={styles.bar} />
          <View style={[styles.bar, { left: a + THUMB / 2, right: undefined, width: b - a, backgroundColor: colors.accent }]} />
          <View style={[styles.thumb, { left: spot(value) }]} />
        </View>
      </GestureDetector>
      {bare ? null : <Text style={styles.value}>{text}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', height: 48, gap: 10 },
  label: { width: 62, fontFamily: fonts.medium, fontSize: 14, color: colors.textDim },
  touch: { flex: 1, height: 48, justifyContent: 'center' },
  bar: { position: 'absolute', left: THUMB / 2, right: THUMB / 2, top: 22, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.14)' },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: colors.accent, boxShadow: '0 1px 5px rgba(0,0,0,0.45)' },
  value: { width: 62, textAlign: 'right', fontFamily: fonts.medium, fontSize: 14, color: colors.text, fontVariant: ['tabular-nums'] },
});
