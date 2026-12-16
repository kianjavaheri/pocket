import { useMemo, useRef, useState } from 'react';
import { type GestureResponderEvent, type LayoutChangeEvent, View } from 'react-native';

import { colors } from '@/theme';

const BAR = 3;
const GAP = 2;

/**
 * Tap or drag anywhere to seek. Renders the stored 200-point summary resampled to fit the
 * width; falls back to a flat line when the waveform hasn't been computed yet.
 */
export function Waveform({
  peaks,
  progress,
  onSeek,
  height = 72,
  markers = [],
}: {
  peaks: number[] | null;
  progress: number; // 0..1
  onSeek?: (fraction: number) => void;
  height?: number;
  /** Fractions (0..1) where timestamped notes sit. */
  markers?: number[];
}) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const x0 = useRef(0);

  const bars = useMemo(() => {
    const n = Math.max(1, Math.floor(width / (BAR + GAP)));
    if (!peaks?.length) return Array.from({ length: n }, () => 0.08);
    return Array.from({ length: n }, (_, i) => {
      const a = Math.floor((i / n) * peaks.length);
      const b = Math.max(a + 1, Math.floor(((i + 1) / n) * peaks.length));
      let m = 0;
      for (let j = a; j < b; j++) m = Math.max(m, peaks[j] ?? 0);
      return Math.max(0.06, m);
    });
  }, [peaks, width]);

  const shown = drag ?? progress;
  const frac = (e: GestureResponderEvent) => Math.min(1, Math.max(0, (e.nativeEvent.pageX - x0.current) / Math.max(1, width)));

  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{ height }}
      onStartShouldSetResponder={() => !!onSeek}
      onMoveShouldSetResponder={() => !!onSeek}
      onResponderGrant={(e) => {
        x0.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
        setDrag(frac(e));
      }}
      onResponderMove={(e) => setDrag(frac(e))}
      onResponderRelease={(e) => {
        onSeek?.(frac(e));
        setDrag(null);
      }}
      onResponderTerminate={() => setDrag(null)}>
      {/* Children ignore touches so locationX is always relative to this container. */}
      <View pointerEvents="none" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: GAP }}>
      {bars.map((v, i) => (
        <View
          key={i}
          style={{
            width: BAR,
            height: Math.max(2, v * height),
            borderRadius: BAR / 2,
            backgroundColor: i / bars.length < shown ? colors.accent : '#3A3936',
          }}
        />
      ))}
      </View>
      {width > 0 &&
        markers.map((m, i) => (
          <View
            key={`m${i}`}
            pointerEvents="none"
            style={{ position: 'absolute', left: m * width - 3, top: -10, width: 6, height: 6, borderRadius: 3, backgroundColor: '#F2B880' }}
          />
        ))}
    </View>
  );
}
