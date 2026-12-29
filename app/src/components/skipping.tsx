// Swiping sideways goes to the next song or the one before, on the live bar and on Listen. The songs lie next
// to each other in a row that moves with the finger. Each one keeps its place when it becomes the one that's
// on, so nothing has to jump back.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { type LongPressGesture, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { create } from 'zustand';

import { usePlayer } from '@/stores/player';
import { followSideways } from './fingerDrag';
import { haptic } from './primitives';

const native = Platform.OS !== 'web';
const SPRING = { damping: 30, stiffness: 280, mass: 0.9, overshootClamping: true };
/** How long another device gets to say it moved on, before the row goes back. */
const GIVE_UP_MS = 4000;

type Way = 1 | -1;
/** The last swipe: which row, and the song it goes to. In a store, so it's there together with the player's change. */
const useSwiped = create<{ n: number; row: string; to: string; way: Way }>(() => ({ n: 0, row: '', to: '', way: 1 }));

/**
 * `id`: the song that's shown. `row`: a name for this row; there's more than one. `width`: from one song to the next.
 * `hold`: a finger on this never swipes (the seek line).
 */
export function useSkipping(row: string, id: string | undefined, width: number, hold?: LongPressGesture) {
  const on = usePlayer((s) => !!id && s.queue[s.index]?.trackId === id);
  const next = usePlayer((s) => s.queue[s.upNext ?? -1]?.trackId);
  const before = usePlayer((s) => s.queue[s.before ?? -1]?.trackId);
  const swiped = useSwiped();
  const near: { next?: string; before?: string } = on ? { next, before } : { next: undefined, before: undefined };
  const [shown, setShown] = useState({ id, place: 0, n: swiped.n, ...near });
  if (id !== shown.id) {
    const mine = swiped.n !== shown.n && swiped.row === row && swiped.to === id;
    setShown({ id, place: shown.place + (mine ? swiped.way : 0), n: swiped.n, ...near });
  } else if (on && (next !== shown.next || before !== shown.before)) {
    // (Not while the player is a step ahead of what's shown: the one coming in is still the next.)
    setShown({ ...shown, ...near });
  }

  const x = useSharedValue(0);
  const place = useSharedValue(0);
  const from = useSharedValue(0);
  /** A finger moves it. */
  const held = useSharedValue(false);
  const now = useRef({ shown, width });
  useEffect(() => {
    now.current = { shown, width };
  });
  useEffect(() => {
    // Went on by itself, or the screen turned: straight there.
    if (place.get() !== shown.place || Math.abs(x.get() + shown.place * width) > width * 1.01) x.set(-shown.place * width);
    place.set(shown.place);
  }, [shown.place, width, place, x]);

  const settle = () => {
    const { shown: s, width: w } = now.current;
    place.set(s.place);
    x.set(withSpring(-s.place * w, SPRING));
  };
  /** Only what's on can be swiped away, and only once the last swipe has arrived. */
  const [hasNext, hasBefore] = [on && !!shown.next, on && !!shown.before];
  const go = (way: Way) => {
    const to = way > 0 ? shown.next : shown.before;
    haptic();
    if (!to || to === id) settle();
    else {
      const n = useSwiped.getState().n + 1;
      useSwiped.setState({ n, row, to, way });
      setTimeout(() => now.current.shown.n < n && settle(), GIVE_UP_MS);
    }
    const p = usePlayer.getState();
    if (way > 0) p.next();
    else p.previous(true);
  };

  const at = shown.place;
  const drag = (by: number) => {
    'worklet';
    const ok = place.get() === at && (by < 0 ? hasNext : hasBefore);
    // Nothing there: it gives a little.
    x.set(from.get() + (ok ? by : by * 0.18));
  };
  const drop = (by: number, velocity: number): Way | 0 => {
    'worklet';
    const way: Way = by < 0 ? 1 : -1;
    const far = Math.abs(by) > width * 0.3 || (Math.abs(by) > 16 && velocity * -way > 450);
    const goes = far && place.get() === at && (way > 0 ? hasNext : hasBefore);
    const to = place.get() + (goes ? way : 0);
    place.set(to);
    x.set(withSpring(-to * width, { ...SPRING, velocity }));
    return goes ? way : 0;
  };

  const pan = usePanGesture({
    enabled: native && width > 0,
    activeOffsetX: [-14, 14],
    failOffsetY: [-12, 12],
    requireToFail: hold,
    onActivate: () => {
      'worklet';
      held.set(true);
      from.set(x.get());
    },
    onUpdate: (e) => {
      'worklet';
      drag(e.translationX);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!held.get()) return;
      held.set(false);
      const way = drop(e.translationX, e.velocityX);
      if (way) scheduleOnRN(go, way);
    },
    onFinalize: () => {
      'worklet';
      // Taken away half way (a call).
      if (!held.get()) return;
      held.set(false);
      x.set(withSpring(-place.get() * width, SPRING));
    },
  });

  /** The same in a browser. */
  const onPointerDown = (e: PointerEvent) =>
    followSideways(e, {
      start: () => from.set(x.get()),
      move: drag,
      end: (by, velocity, canceled) => {
        const way = drop(canceled ? 0 : by, velocity);
        if (way) go(way);
      },
    });

  return { pan, onPointerDown, x, shown, width };
}

/** The song that's on, with the ones beside it out of sight. Fills what it's in. */
export function SongRow({ skipping, children }: { skipping: ReturnType<typeof useSkipping>; children: (id: string, current: boolean) => ReactNode }) {
  const { x, shown, width } = skipping;
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const songs = [
    { at: shown.place - 1, id: width ? shown.before : undefined },
    { at: shown.place, id: shown.id },
    { at: shown.place + 1, id: width ? shown.next : undefined },
  ];
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      {songs.map(({ at, id }) => {
        const current = at === shown.place;
        return id ? (
          <View key={at} pointerEvents={current ? 'auto' : 'none'} aria-hidden={!current} accessibilityElementsHidden={!current} style={[StyleSheet.absoluteFill, { transform: [{ translateX: at * width }] }]}>
            {children(id, current)}
          </View>
        ) : null;
      })}
    </Animated.View>
  );
}
