// Phones: a song swiped to the right goes in the queue, as in Spotify. A strip with the icon comes in from the
// left; it lights up once letting go counts.
import { type ReactNode, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolateColor, type SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors } from '@/theme';
import { dom } from './desktop/dom';
import { followSideways } from './fingerDrag';
import { haptic } from './primitives';
import { queueSongs } from './queue';
import { QueueAddIcon } from './QueueIcon';

const web = Platform.OS === 'web';
const BACK = { damping: 32, stiffness: 340, mass: 0.9, overshootClamping: true };
/** The list's margin: the strip starts at the edge of the screen. */
const EDGE = 16;

export function SwipeToQueue({ id, off, paused, children }: { id: string; /** Picking songs. */ off?: boolean; /** The same, without drawing the row again. */ paused?: SharedValue<boolean>; children: ReactNode }) {
  const [width, setWidth] = useState(390);
  const x = useSharedValue(0);
  const from = useSharedValue(0);
  const far = useSharedValue(false);
  const lit = useSharedValue(0);

  const drag = (by: number) => {
    'worklet';
    if (paused?.get()) return;
    const to = Math.max(0, by);
    const soft = width * 0.46;
    x.set(to < soft ? to : soft + (to - soft) * 0.2);
    const now = to > width * 0.25;
    if (now === far.get()) return;
    far.set(now);
    lit.set(withTiming(now ? 1 : 0, { duration: 130 }));
    scheduleOnRN(haptic);
  };
  /** Answers whether it goes in the queue. */
  const drop = () => {
    'worklet';
    const goes = far.get();
    x.set(
      withSpring(0, BACK, (done) => {
        if (done) lit.set(0);
      }),
    );
    far.set(false);
    return goes;
  };
  const queue = () => queueSongs([id]);

  const pan = usePanGesture({
    enabled: !web && !off,
    activeOffsetX: 16,
    failOffsetX: -12,
    failOffsetY: [-10, 10],
    onActivate: (e) => {
      'worklet';
      from.set(e.translationX);
      lit.set(0);
      far.set(false);
    },
    onUpdate: (e) => {
      'worklet';
      drag(e.translationX - from.get());
    },
    onDeactivate: () => {
      'worklet';
      if (drop()) scheduleOnRN(queue);
    },
    onFinalize: () => {
      'worklet';
      // Taken away half way.
      if (far.get()) drop();
      else if (x.get() > 0) x.set(withSpring(0, BACK));
    },
  });
  const onPointerDown = (e: PointerEvent) => {
    if (off) return;
    followSideways(e, {
      start: () => {
        lit.set(0);
        far.set(false);
      },
      move: drag,
      end: (_by, _velocity, canceled) => {
        if (canceled) far.set(false);
        if (drop()) queue();
      },
    }, 1);
  };

  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const strip = useAnimatedStyle(() => ({ width: x.get(), backgroundColor: interpolateColor(lit.get(), [0, 1], ['#3B3B40', colors.on]) }));
  const mark = useAnimatedStyle(() => ({ opacity: Math.min(1, x.get() / 44), transform: [{ scale: 0.88 + 0.16 * lit.get() }] }));
  const plain = useAnimatedStyle(() => ({ opacity: 1 - lit.get() }));
  const dark = useAnimatedStyle(() => ({ opacity: lit.get() }));

  const body = (
    <View {...(web ? dom({ onPointerDown }) : null)} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[styles.box, web && ({ touchAction: 'pan-y' } as object)]}>
      <Animated.View pointerEvents="none" style={[styles.strip, strip]}>
        <Animated.View style={mark}>
          <Animated.View style={plain}>
            <QueueAddIcon size={24} color="#FFFFFF" strokeWidth={2} />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, dark]}>
            <QueueAddIcon size={24} color={colors.accentText} strokeWidth={2} />
          </Animated.View>
        </Animated.View>
      </Animated.View>
      <Animated.View style={row}>{children}</Animated.View>
    </View>
  );
  return web ? body : <GestureDetector gesture={pan}>{body}</GestureDetector>;
}

const styles = StyleSheet.create({
  box: { marginHorizontal: -EDGE, paddingHorizontal: EDGE, overflow: 'hidden' },
  strip: { position: 'absolute', left: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
