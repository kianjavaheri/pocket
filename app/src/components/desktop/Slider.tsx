import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { colors } from '@/theme';
import { dom } from './dom';

/** Thin horizontal slider (scrubber / volume) with pointer capture, desktop-style hover thumb. */
export function Slider({
  value,
  glide,
  onChange,
  onCommit,
  disabled,
  height = 14,
  label,
}: {
  value: number; // 0..1
  /** The same, moving along with the song (glide.ts). */
  glide?: SharedValue<number>;
  onChange?: (v: number) => void;
  /** Called on release (seeking is expensive; volume can use onChange). */
  onCommit?: (v: number) => void;
  disabled?: boolean;
  height?: number;
  label: string;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState(false);
  const shown = Math.min(1, Math.max(0, drag ?? value));

  const still = useSharedValue(shown);
  useEffect(() => still.set(shown), [shown, still]);
  const x = glide && drag === null ? glide : still;
  const fill = useAnimatedStyle(() => ({ width: `${x.get() * 100}%` }));
  const thumb = useAnimatedStyle(() => ({ left: `${x.get() * 100}%` }));

  const at = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
  };

  const handlers = dom({
    onPointerDown: (e: PointerEvent) => {
      if (disabled) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      const v = at(e);
      setDrag(v);
      onChange?.(v);
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag === null) return;
      const v = at(e);
      setDrag(v);
      onChange?.(v);
    },
    onPointerUp: (e: PointerEvent) => {
      if (drag === null) return;
      onCommit?.(at(e));
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    role: 'slider',
    'aria-label': label,
    'aria-valuenow': Math.round(shown * 100),
  });

  const active = (hover || drag !== null) && !disabled;
  return (
    <View {...handlers} style={{ height, justifyContent: 'center', cursor: disabled ? 'default' : 'pointer', flex: 1 } as object}>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: '#2A2A2F', overflow: 'hidden' }}>
        <Animated.View style={[{ height: 4, backgroundColor: active ? colors.text : '#B9B7B1' }, fill]} />
      </View>
      {active ? (
        <Animated.View
          pointerEvents="none"
          style={[{ position: 'absolute', marginLeft: -6, width: 12, height: 12, borderRadius: 6, backgroundColor: colors.text, boxShadow: '0 1px 4px rgba(0,0,0,0.5)' } as object, thumb]}
        />
      ) : null}
    </View>
  );
}
