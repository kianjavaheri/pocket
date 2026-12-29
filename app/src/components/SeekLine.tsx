import { useState } from 'react';
import { type LayoutChangeEvent, Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, type LongPressGesture, usePanGesture } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';

import { colors } from '@/theme';
import { dom } from './desktop/dom';

const clamp01 = (f: number) => Math.min(1, Math.max(0, f));

interface SeekLineProps {
  /** 0 to 1 (glide.ts), and where the finger is while there's one on it. */
  at: SharedValue<number>;
  onSeek: (f: number) => void;
  /** Where the finger is; null once it's let go. */
  onScrub: (f: number | null) => void;
  /** iPhone: the sheet's guard. A finger on the line never pulls the sheet. */
  hold?: LongPressGesture;
}

/** A line with a ball: tap or drag anywhere on it. (The waveform is in the song's details.) */
export const SeekLine = (p: SeekLineProps) => (Platform.OS === 'web' ? <BrowserSeek {...p} /> : <NativeSeek {...p} />);

function NativeSeek({ at, onSeek, onScrub, hold }: SeekLineProps) {
  const [width, setWidth] = useState(1);
  const [held, setHeld] = useState(false);
  const show = (f: number | null) => {
    setHeld(f !== null);
    onScrub(f);
  };
  const pan = usePanGesture({
    minDistance: 0,
    runOnJS: true,
    shouldCancelWhenOutside: false,
    hitSlop: { top: 10, bottom: 10 },
    simultaneousWith: hold,
    onBegin: (e) => show(clamp01(e.x / width)),
    onUpdate: (e) => show(clamp01(e.x / width)),
    onFinalize: (e) => {
      // A plain tap never becomes a drag and arrives as canceled: it still means "go there".
      onSeek(clamp01(e.x / width));
      show(null);
    },
  });
  const line = (
    <View>
      <GestureDetector gesture={pan}>
        <Line at={at} width={width} held={held} onLayout={(e) => setWidth(Math.max(1, e.nativeEvent.layout.width))} />
      </GestureDetector>
    </View>
  );
  return hold ? <GestureDetector gesture={hold}>{line}</GestureDetector> : line;
}

function BrowserSeek({ at: shown, onSeek, onScrub }: SeekLineProps) {
  const [width, setWidth] = useState(1);
  /** Which finger: a second one doesn't take over. */
  const [drag, setDrag] = useState<number | null>(null);
  const at = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return clamp01((e.clientX - r.left) / Math.max(1, r.width));
  };
  const show = (e: PointerEvent) => {
    setDrag(e.pointerId);
    onScrub(at(e));
  };
  const stop = () => {
    setDrag(null);
    onScrub(null);
  };
  const events = dom({
    onPointerDown: (e: PointerEvent) => {
      if (drag !== null || e.button > 0) return;
      e.stopPropagation(); // not for the sheet
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      show(e);
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag === e.pointerId) show(e);
    },
    onPointerUp: (e: PointerEvent) => {
      if (drag !== e.pointerId) return;
      onSeek(at(e));
      stop();
    },
    onPointerCancel: (e: PointerEvent) => {
      if (drag === e.pointerId) stop();
    },
  });
  return (
    <View {...events} style={{ paddingVertical: 8, marginVertical: -8, touchAction: 'none' } as object}>
      <Line at={shown} width={width} held={drag !== null} onLayout={(e) => setWidth(Math.max(1, e.nativeEvent.layout.width))} />
    </View>
  );
}

export function Line({ at, width, held, onLayout }: { at: SharedValue<number>; width: number; held: boolean; onLayout: (e: LayoutChangeEvent) => void }) {
  const ball = held ? 18 : 12;
  const done = useAnimatedStyle(() => ({ transform: [{ translateX: (at.get() - 1) * width }] }));
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: at.get() * width }] }));
  return (
    <View onLayout={onLayout} accessibilityRole="adjustable" accessibilityLabel="Seek" style={styles.touch}>
      <View style={styles.line}>
        <Animated.View style={[styles.done, done]} />
      </View>
      <Animated.View pointerEvents="none" style={[styles.ball, { left: -ball / 2, top: 14 - ball / 2, width: ball, height: ball, borderRadius: ball / 2 }, place]} />
    </View>
  );
}

const styles = StyleSheet.create({
  touch: { height: 28, justifyContent: 'center' },
  line: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' },
  done: { height: 4, borderRadius: 2, backgroundColor: colors.text },
  ball: { position: 'absolute', backgroundColor: colors.text },
});
