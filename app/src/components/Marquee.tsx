// One line of text. When it's too long for its place it moves along by itself, waits at the end, and moves back.
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, type StyleProp, type TextStyle, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { Text } from './primitives';

/** Points per second. Slow enough to read along. */
const SPEED = 24;
/** Before it sets off, and how long it stands still at each end. */
const START = 1500;
const WAIT = 2500;
/** Where it goes on past the edge, it fades out. */
const FADE = 18;

/** `active`: it's on screen. `text` that changes should come with another `key`, so it starts from the front. */
export function Marquee({ text, style, active = true }: { text: string; style: StyleProp<TextStyle>; active?: boolean }) {
  const still = useReducedMotion();
  const [room, setRoom] = useState(0);
  const [length, setLength] = useState(0);
  const over = room > 0 && length > room + 1 ? Math.ceil(length - room) : 0;
  const moves = over > 0 && active && !still;
  const x = useSharedValue(0);
  useEffect(() => {
    if (!moves) return x.set(0);
    const way = { duration: Math.max(600, (over / SPEED) * 1000), easing: Easing.linear };
    x.set(withDelay(START, withRepeat(withSequence(withTiming(-over, way), withDelay(WAIT, withTiming(0, way)), withDelay(WAIT, withTiming(0, { duration: 0 }))), -1)));
    return () => cancelAnimation(x);
  }, [moves, over, x]);
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  // A little of the text is gone at each side only while there's more of it there.
  const left = useAnimatedStyle(() => ({ opacity: Math.min(1, -x.get() / FADE) }));
  const right = useAnimatedStyle(() => ({ opacity: Math.min(1, (over + x.get()) / FADE) }));
  return (
    <View onLayout={(e) => setRoom(e.nativeEvent.layout.width)} style={styles.line} accessible accessibilityLabel={text}>
      <Animated.View style={[styles.text, moves ? { width: length + 1 } : { maxWidth: '100%' }, move]}>
        <Text numberOfLines={1} style={style}>
          {text}
        </Text>
      </Animated.View>
      {/* Not seen: how long it would like to be. */}
      <View pointerEvents="none" aria-hidden style={styles.measure}>
        <Text numberOfLines={1} onLayout={(e) => setLength(e.nativeEvent.layout.width)} style={[style, styles.free]}>
          {text}
        </Text>
      </View>
      {moves ? (
        <>
          <Animated.View pointerEvents="none" style={[styles.fade, { left: 0, backgroundImage: 'linear-gradient(to right, #000000, rgba(0,0,0,0))' } as object, left]} />
          <Animated.View pointerEvents="none" style={[styles.fade, { right: 0, backgroundImage: 'linear-gradient(to left, #000000, rgba(0,0,0,0))' } as object, right]} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { overflow: 'hidden' },
  text: { alignSelf: 'flex-start' },
  /** Room for any length, without making the page wider. */
  measure: { position: 'absolute', top: 0, left: 0, width: 4000, flexDirection: 'row', opacity: 0 },
  free: Platform.OS === 'web' ? ({ whiteSpace: 'pre' } as object) : {},
  fade: { position: 'absolute', top: 0, bottom: 0, width: FADE },
});
