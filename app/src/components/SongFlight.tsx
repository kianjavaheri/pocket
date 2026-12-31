// Going from Listen to Review and back is one movement: the cover travels from its place in one to its place in
// the other while the rest fades over. Each view has its own cover, which only shows once the traveling one
// has landed exactly on top of it.
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { Easing, type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { colors, coverBg, monogram } from '@/theme';
import { Letter } from './Cover';

export interface CoverSpot {
  x: number;
  y: number;
  size: number;
}

export interface SongFlight {
  /** 0 is Listen, 1 is Review, and on the way it's in between. */
  at: SharedValue<number>;
  /** How far Review is scrolled: its cover goes along. */
  scrollY: SharedValue<number>;
  /** Where the cover is on Listen (it depends on the phone's height). */
  listen: CoverSpot | null;
  setListen: (spot: CoverSpot) => void;
  /** How high the top of Review is, up to its waveform: that far the color of the cover goes. */
  topH: number;
  setTopH: (height: number) => void;
}

export const FLIGHT = { duration: 420, easing: Easing.bezier(0.32, 0.72, 0, 1) };
export const COVER_RADIUS = 12;
/** Above the cover on Review, from the top bar. */
export const REVIEW_COVER_TOP = 14;
export const reviewCoverSize = (width: number) => Math.min(width - 112, 260);

export function useSongFlight(at: SharedValue<number>): SongFlight {
  const scrollY = useSharedValue(0);
  const [listen, setSpot] = useState<CoverSpot | null>(null);
  const setListen = (s: CoverSpot) => setSpot((was) => (was && was.x === s.x && was.y === s.y && was.size === s.size ? was : s));
  const [topH, setTopH] = useState(0);
  return { at, scrollY, listen, setListen, topH, setTopH };
}

/** For a view's own cover: there while its view is (`end`: which one that is), hidden while the cover is traveling. */
export function useLanded(flight: SongFlight | undefined, end: 0 | 1) {
  const still = useSharedValue<number>(end);
  const at = flight?.at ?? still;
  return useAnimatedStyle(() => ({ opacity: at.get() === end ? 1 : 0 }));
}

export function FlyingCover({ title, url, flight }: { title: string; url?: string | null; flight: SongFlight }) {
  const { width } = useWindowDimensions();
  const { at, scrollY, listen } = flight;
  const size = listen?.size ?? 0;
  const from = listen ?? { x: 0, y: 0 };
  const small = reviewCoverSize(width);
  const to = { x: (width - small) / 2, y: REVIEW_COVER_TOP };
  const style = useAnimatedStyle(() => {
    const p = at.get();
    if (!size || p <= 0 || p >= 1) return { opacity: 0 };
    const scale = 1 + (small / size - 1) * p;
    return {
      opacity: 1,
      // Scaled down, but its corners stay as round as they are at both ends.
      borderRadius: COVER_RADIUS / scale,
      transform: [{ translateX: from.x + (to.x - from.x) * p }, { translateY: from.y + (Math.max(to.y - scrollY.get(), -small - 40) - from.y) * p }, { scale }],
    };
  });
  if (!size) return null;
  const { letter, tint } = monogram(title);
  return (
    <Animated.View pointerEvents="none" aria-hidden style={[styles.cover, { width: size, height: size }, url ? { backgroundColor: colors.surface } : { backgroundColor: coverBg(tint), borderWidth: 1, borderColor: `${tint}1A` }, style]}>
      {url ? (
        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <Letter letter={letter} tint={tint} size={size} />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', top: 0, left: 0, transformOrigin: 'top left', overflow: 'hidden', borderCurve: 'circular', alignItems: 'center', justifyContent: 'center' },
});
