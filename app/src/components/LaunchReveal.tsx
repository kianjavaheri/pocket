import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors } from '@/theme';

/** Must match the expo-splash-screen plugin config in app.json (image + imageWidth). */
const SPLASH_IMAGE = require('../../assets/images/splash-icon.png');
const SPLASH_SIZE = 88;

// Timings measured frame by frame from the reference launch recording.
const HOLD_MS = 60; // splash rests a beat before anything moves
const FADE_MS = 420; // the app fades in behind the logo
const ZOOM_DELAY_MS = 160; // the logo starts flying a moment after the fade begins
const ZOOM_MS = 460; // the logo scales up toward you while fading out
const END_SCALE = 3.2;

/** Only on a cold start: not again after signing out/in. */
let played = false;

/**
 * Launch animation. The native splash hands off to an identical copy here (same image, size and
 * position), so the swap is invisible. Then the app fades in behind the logo while the logo
 * scales up and dissolves.
 */
export function LaunchReveal() {
  const [done, setDone] = useState(Platform.OS === 'web' || played);
  const reduced = useReducedMotion();
  const started = useRef(false);
  const cover = useSharedValue(1);
  const fly = useSharedValue(0);

  const start = () => {
    if (started.current) return;
    started.current = true;
    played = true;
    void SplashScreen.hideAsync();
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished) scheduleOnRN(setDone, true);
    };
    if (reduced) {
      cover.set(withTiming(0, { duration: 250 }));
      fly.set(withTiming(1, { duration: 250 }, finish));
      return;
    }
    cover.set(withDelay(HOLD_MS, withTiming(0, { duration: FADE_MS, easing: Easing.out(Easing.quad) })));
    fly.set(withDelay(HOLD_MS + ZOOM_DELAY_MS, withTiming(1, { duration: ZOOM_MS, easing: Easing.in(Easing.cubic) }, finish)));
  };

  // Safety net: never leave the splash up if the image load event doesn't arrive.
  useEffect(() => {
    if (done) {
      void SplashScreen.hideAsync();
      return;
    }
    const id = setTimeout(start, 1500);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const coverStyle = useAnimatedStyle(() => ({ opacity: cover.get() }));
  const logoStyle = useAnimatedStyle(() => {
    const t = fly.get();
    return {
      opacity: 1 - t,
      transform: [{ scale: reduced ? 1 : 1 + (END_SCALE - 1) * t }],
    };
  });

  if (done) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, coverStyle]} />
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Animated.Image source={SPLASH_IMAGE} onLoad={start} style={[styles.logo, logoStyle]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  logo: { width: SPLASH_SIZE, height: SPLASH_SIZE },
});
