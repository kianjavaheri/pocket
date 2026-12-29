// A seek line that moves like the song does. The player says where it is a few times a second; in between
// the line goes on by itself, drawn every frame without React.
import { useEffect, useRef } from 'react';
import { Easing, ReduceMotion, type SharedValue, useSharedValue, withTiming } from 'react-native-reanimated';

/** Closer than this (seconds) to where the player says it is, it just goes on. */
const CLOSE = 0.12;
/** Up to here it makes up the difference on the way, which nobody sees. Further off, it jumps there. */
const NEAR = 0.6;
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

/** The line on its way: at `line` (seconds) when the clock said `time`, and at `end` after `length` seconds. */
interface Run {
  line: number;
  time: number;
  length: number;
  end: number;
  duration: number;
}
const placeOf = (r: Run) => {
  const done = r.length > 0 ? Math.min(1, (Date.now() - r.time) / 1000 / r.length) : 1;
  return r.line + (r.end - r.line) * done;
};

/** How far the song is, 0 to 1. */
export function useGlide({ position, duration, running, until, held = null }: Song): SharedValue<number> {
  const at = useSharedValue(duration ? clamp01(position / duration) : 0);
  const run = useRef<Run | null>(null);
  /** Pressed play, but no sound yet (a phone's speakers take a moment to wake up): where the player still is. */
  const waiting = useRef<number | null>(null);
  useEffect(() => {
    const was = run.current;
    if (held !== null || !running || !duration) {
      run.current = null;
      waiting.current = null;
      if (held !== null || !duration) return at.set(held ?? 0);
      // Paused: it stays where it is. The player's last word is a bit older than that.
      const line = was && was.duration === duration ? placeOf(was) : position;
      return at.set(clamp01((Math.abs(line - position) < NEAR ? line : position) / duration));
    }
    const end = until && until > position ? Math.min(until, duration) : duration;
    if (!was) {
      // Setting off before the song does would mean going back again.
      waiting.current ??= position;
      if (waiting.current === position) return;
    }
    waiting.current = null;
    // Not started yet: the line is standing where it was left.
    const line = was?.duration === duration ? placeOf(was) : at.get() * duration;
    const off = Math.abs(line - position);
    if (was && was.duration === duration && was.end === end && off < CLOSE) return;
    // At the end of a loop there's nothing left to make it up in.
    const jump = off > NEAR || line >= end || end - position < NEAR;
    const length = Math.max(0, end - position);
    run.current = { line: jump ? position : line, time: Date.now(), length, end, duration };
    if (jump) at.set(clamp01(position / duration));
    // (With "Reduce Motion" on it would jump to the end at once.)
    at.set(withTiming(clamp01(end / duration), { duration: length * 1000, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
  }, [position, duration, running, until, held, at]);
  return at;
}
