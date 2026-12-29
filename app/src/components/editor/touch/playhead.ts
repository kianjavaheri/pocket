// Where the touch editor's playhead is, and how far the strip is zoomed in. The strip moves on the UI
// thread, so while a finger or a glide moves it, this is ahead of transport.ts; `now` brings them together.
import * as E from '@shared/edit';
import { useEffect, useRef } from 'react';
import { cancelAnimation, Easing, type SharedValue, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { sourceOf } from '../sources';
import { total, useEditor } from '../store';
import { looping, pause, position, running, seek } from '../transport';

/** Clips closing a gap, and the strip going somewhere by itself. The same, so they move as one. */
export const SLIDE = { duration: 220, easing: Easing.out(Easing.cubic) };

export interface Playhead {
  /** Seconds. */
  head: SharedValue<number>;
  /** Where it's gliding to by itself, or -1. What's there is already what you're working on. */
  aim: SharedValue<number>;
  /** Pixels per second. */
  zoom: SharedValue<number>;
  /** A finger took hold of the strip: it leads until `letGo`. */
  grab: () => void;
  /** Wherever the strip came to rest. */
  letGo: (t: number) => void;
  /** The moment under the line, exactly. */
  now: () => number;
  goTo: (t: number) => void;
}

export function usePlayhead(): Playhead {
  const head = useSharedValue(position());
  const aim = useSharedValue(-1);
  const zoom = useSharedValue(0);
  const held = useRef(false);
  const playing = useEditor((s) => s.playing);
  const moved = useEditor((s) => s.moved);
  const loop = useEditor((s) => s.loop);
  const length = useEditor((s) => E.totalOf(s.edit, sourceOf));

  useEffect(() => {
    if (held.current && !playing) return;
    if (!playing || !running()) {
      head.set(
        withTiming(position(), SLIDE, (done) => {
          'worklet';
          if (done) aim.set(-1);
        }),
      );
      return;
    }
    const turn = looping();
    const to = (t: number, from: number) => withTiming(t, { duration: Math.max(0, t - from) * 1000, easing: Easing.linear });
    const run = () => {
      const at = position();
      aim.set(-1);
      head.set(at);
      if (!turn) return head.set(to(length, at));
      // A hair before its end: right on it is the next clip already.
      const last = turn.end - 0.002;
      head.set(withSequence(to(last, at), withRepeat(withSequence(withTiming(turn.start, { duration: 0 }), to(last, turn.start)), -1)));
    };
    run();
    const check = setInterval(() => {
      const off = Math.abs(head.get() - position());
      if (Math.min(off, turn ? turn.end - turn.start - off : off) > 0.05) run();
    }, 1000);
    return () => clearInterval(check);
  }, [playing, moved, loop, length, head, aim]);

  return {
    head,
    aim,
    zoom,
    grab() {
      aim.set(-1);
      held.current = true;
      pause();
    },
    letGo(t) {
      held.current = false;
      seek(t);
    },
    now() {
      if (useEditor.getState().playing) return position();
      if (held.current) {
        cancelAnimation(head);
        held.current = false;
        seek(head.get());
      }
      return Math.min(position(), total());
    },
    goTo(t) {
      held.current = false;
      // There's nothing left to play from the end: it stops there, not back at the beginning.
      if (t >= total() - 0.01) pause();
      aim.set(Math.max(0, Math.min(total(), t)));
      seek(t);
    },
  };
}
