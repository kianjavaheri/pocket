// A seek line that moves like the song does. The player says where it is a few times a second; in between
// the line goes on by itself, drawn every frame without React.
import { useEffect, useRef } from 'react';
import { Easing, ReduceMotion, type SharedValue, useSharedValue, withTiming } from 'react-native-reanimated';

/** Closer than this (seconds) to where the player says it is, it just goes on. */
const CLOSE = 0.12;
const clamp01 = (f: number) => Math.min(1, Math.max(0, f || 0));

interface Song {
  /** Seconds. */
  position: number;
  duration: number;
  running: boolean;
  /** Where it turns back (a loop), if not at the end. */
  until?: number;
  /** Under a finger: stays there. (0 to 1) */
  held?: number | null;
}

/** How far the song is, 0 to 1. */
export function useGlide({ position, duration, running, until, held = null }: Song): SharedValue<number> {
  const at = useSharedValue(duration ? clamp01(position / duration) : 0);
  const from = useRef<{ position: number; time: number; duration: number; end: number } | null>(null);
  useEffect(() => {
    if (held !== null || !running || !duration) {
      from.current = null;
      at.set(held ?? (duration ? clamp01(position / duration) : 0));
      return;
    }
    const now = Date.now();
    const end = until && until > position ? Math.min(until, duration) : duration;
    const f = from.current;
    if (f && f.duration === duration && f.end === end && Math.abs(f.position + (now - f.time) / 1000 - position) < CLOSE) return;
    from.current = { position, time: now, duration, end };
    at.set(clamp01(position / duration));
    // (With "Reduce Motion" on it would jump to the end at once.)
    at.set(withTiming(clamp01(end / duration), { duration: Math.max(0, end - position) * 1000, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
  }, [position, duration, running, until, held, at]);
  return at;
}
