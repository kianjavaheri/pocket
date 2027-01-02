// A seek line that moves like the song does, drawn every frame without React. On a computer it goes by the clock of the
// sound itself. On a phone the player says where it is a few times a second, and in between the line goes on by itself.
import { useLayoutEffect, useRef } from 'react';
import { cancelAnimation, Easing, ReduceMotion, type SharedValue, useSharedValue, withTiming } from 'react-native-reanimated';

import { engine } from '@/lib/engine';
import { Clock } from '@/lib/playClock';
import { usePlayer } from '@/stores/player';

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
  speed: number;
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
  /** Where the line stood when the sound stopped, and what the player says about that: a few ms apart, which isn't worth a jump. */
  const stood = useRef<{ line: number; position: number | null } | null>(null);
  const still = held !== null;
  const speed = usePlayer((s) => s.sped?.speed ?? 1);
  // (Layout effects: the line goes to its place together with what's drawn, not a frame later.)
  useLayoutEffect(() => {
    if (!engine.now || !running || !duration || still) return;
    const clock = new Clock(at.get() * duration);
    let frame = requestAnimationFrame(function next(ms) {
      const now = engine.now!();
      // (Null: another device plays, and the other effect does it.)
      if (now !== null) at.set(clamp01(clock.at(now, ms, engine.pace?.()) / duration));
      frame = requestAnimationFrame(next);
    });
    return () => {
      cancelAnimationFrame(frame);
      stood.current = { line: clock.line, position: null };
    };
  }, [running, duration, still, at]);
  useLayoutEffect(() => {
    const was = run.current;
    if (running && held === null && duration && engine.now?.() != null) {
      run.current = null;
      waiting.current = null;
      stood.current = null;
      return;
    }
    if (held !== null || !running || !duration) {
      run.current = null;
      waiting.current = null;
      if (held !== null || !duration) return at.set(held ?? 0);
      const kept = stood.current;
      if (kept && !running) {
        kept.position ??= position;
        if (kept.position === position && Math.abs(kept.line - position) < CLOSE) return at.set(clamp01(kept.line / duration));
        stood.current = null;
      }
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
    if (was && was.duration === duration && was.end === end && was.speed === speed && off < CLOSE) return;
    // At the end of a loop there's nothing left to make it up in.
    const jump = off > NEAR || line >= end || end - position < NEAR;
    const length = Math.max(0, end - position) / speed;
    run.current = { line: jump ? position : line, time: Date.now(), length, end, duration, speed };
    if (jump) at.set(clamp01(position / duration));
    // To the same end again, Reanimated goes on with the animation that's there: from when that one set off, in the shorter time
    // that's left now. The line would run ahead a bit more each time, up to the end of the song. So that one stops first.
    else cancelAnimation(at);
    // (With "Reduce Motion" on it would jump to the end at once.)
    at.set(withTiming(clamp01(end / duration), { duration: length * 1000, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
  }, [position, duration, running, until, held, speed, at]);
  return at;
}
