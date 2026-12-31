// Review on a phone: the color of the cover at the top of the page, gone before the waveform starts.
import { StyleSheet, View } from 'react-native';
import Animated, { interpolate, interpolateColor, type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { create } from 'zustand';

import { rgb } from '@/lib/mainColor';
import { veil } from './desktop/coverColor';

/** How far down, and how much of the color is there. */
const STOPS: [number, number][] = [
  [0, 0.5],
  [0.47, 0.26],
  [0.83, 0.08],
  [1, 0],
];
const image = (color: string) => `linear-gradient(to bottom, ${STOPS.map(([at, share]) => `${veil(color, share)} ${at * 100}%`).join(', ')})`;
/** What that looks like on black. */
const onBlack = (color: string) => STOPS.map(([, share]) => `rgb(${rgb(color).map((v) => Math.round(v * share)).join(',')})`);

const EDGE = 20;
const STRIPS = Array.from({ length: 10 }, (_, i) => 0.95 - i * 0.1);

/** In the sheet: from `top` above it (behind the time and the battery) down to `height`. It goes along when the page scrolls. */
export function CoverFade({ color, top, height, scrollY, at }: { color: string; top: number; height: number; scrollY: SharedValue<number>; at: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ opacity: at.get(), transform: [{ translateY: -Math.max(0, scrollY.get()) }] }));
  return <Animated.View pointerEvents="none" style={[styles.fade, { top: -top, height, backgroundImage: image(color) } as object, style]} />;
}

/** The page goes away under the bar at the top: a soft edge there, in the color that's behind it right then. `from`: where it is, from the top of the color. */
export function CoverEdge({ color, from, height, scrollY, at }: { color: string | null; from: number; height: number; scrollY: SharedValue<number>; at: SharedValue<number> }) {
  const stops = STOPS.map(([where]) => where * height);
  const colors = color && height ? onBlack(color) : null;
  const seen = useAnimatedStyle(() => ({ opacity: at.get() * interpolate(scrollY.get(), [0, 16], [0, 1], 'clamp') }));
  const tint = useAnimatedStyle(() => ({ backgroundColor: colors ? interpolateColor(from + Math.max(0, scrollY.get()), stops, colors) : '#000' }));
  return (
    <Animated.View pointerEvents="none" style={[styles.edge, seen]}>
      {STRIPS.map((opacity) => (
        <Animated.View key={opacity} style={[{ height: EDGE / STRIPS.length, opacity }, tint]} />
      ))}
    </Animated.View>
  );
}

/** In a phone's browser the bar at the top is part of the window, not of the page: the page says which color goes behind both. */
export const usePageFade = create<{ fade: { color: string; height: number } | null }>(() => ({ fade: null }));
const ID = 'page-fade';
export const FADING_PAGE = 'fading-page';

export function PageFade({ bar }: { bar: number }) {
  const fade = usePageFade((s) => s.fade);
  if (!fade) return null;
  return <View nativeID={ID} pointerEvents="none" style={[styles.fade, { height: fade.height + bar, backgroundImage: image(fade.color) } as object]} />;
}

/** The page has scrolled: the color goes along, and the page gets a soft edge under the bar. */
export function movePageFade(scrolled: number) {
  const y = Math.max(0, scrolled);
  document.getElementById(ID)?.style.setProperty('transform', `translateY(${-y}px)`);
  const mask = y > 0 ? `linear-gradient(to bottom, transparent, #000 ${Math.min(16, y)}px)` : '';
  const page = document.getElementById(FADING_PAGE);
  if (!page || page.dataset.mask === mask) return;
  page.dataset.mask = mask;
  page.style.setProperty('mask-image', mask);
  page.style.setProperty('-webkit-mask-image', mask);
}

const styles = StyleSheet.create({
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  edge: { position: 'absolute', top: 0, left: 0, right: 0, height: EDGE },
});
