// Zooming in on the waveform: which part of the song is shown.
import type { TrackVersion } from '@shared/types';
import { useEffect, useState } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import { create } from 'zustand';

import { detailOf } from '@/lib/detail';
import { kv } from '@/lib/storage';
import { useSeekStyle } from './seekStyle';

/** The part that's shown, 0 to 1. */
export interface Part {
  from: number;
  to: number;
}
export const WHOLE: Part = { from: 0, to: 1 };
/** Seconds that are shown as close up as it goes. */
const CLOSEST = 3;
/** What the button does. */
const STEP_IN = 4;
/** The song moved further than it can have played since the last time (it says where it is a few times a second). */
const JUMP = 1.2;

const place = (from: number, span: number): Part => {
  const at = Math.min(1 - span, Math.max(0, from));
  return { from: at, to: at + span };
};
/** `by` times closer, with what's at `f` (0 to 1 across what's shown) staying where it is. */
export function zoomed({ from, to }: Part, by: number, f: number, duration: number): Part {
  const span = Math.min(1, Math.max(Math.min(1, CLOSEST / Math.max(duration, 0.001)), (to - from) / by));
  return span > 0.995 ? WHOLE : place(from + (to - from - span) * f, span);
}
/** `by`: parts of what's shown. */
export const moved = ({ from, to }: Part, by: number): Part => place(from + by * (to - from), to - from);

/** Zoomed in it goes along with the song: the playhead stays in the middle and the waveform moves under it. */
const KEY = 'pocket.waveFollow';
export const useWaveFollow = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: false,
  set: (on) => {
    set({ on });
    void kv.set(KEY, on);
  },
}));
void kv.get<boolean>(KEY).then((on) => on && useWaveFollow.setState({ on }));

/** Drawn while it follows: more than is shown, so it can move for a while before it has to be drawn again. */
export interface Strip extends Part {
  /** Of what's shown. */
  span: number;
}
const BEFORE = 0.3;
const LONG = 2.2;
/** Never closer to its end than this. */
const LEFT = 0.15;
const stripFor = (p: Part): Strip => {
  const span = p.to - p.from;
  const from = Math.max(0, p.from - BEFORE * span);
  return { from, to: Math.min(1, from + LONG * span), span };
};
const outside = (s: Strip, p: Part) => {
  const span = p.to - p.from;
  return Math.abs(s.span - span) > 1e-6 || p.from < s.from - 1e-6 || (s.to < 1 && p.to > s.to - LEFT * span);
};

/**
 * What glides over the drawing is placed on its own thread, a frame later than the drawing itself. If its place were counted from
 * where the drawing starts, there'd be a frame of the wrong part of the song each time that's somewhere else. So it's counted from
 * a point that stays put for as long as it's this close up.
 */
export function useFixedPoint({ from, to }: Part): number {
  const span = to - from;
  const [fixed, setFixed] = useState({ from, span });
  if (Math.abs(fixed.span - span) < 1e-9) return fixed.from;
  setFixed({ from, span });
  return from;
}

export type WaveView = ReturnType<typeof useWaveView>;

/** Kept while versions of the song are compared. `held`: a finger is on it. */
export function useWaveView({ position, at, duration, version, held, pinned }: { position: number; /** The same, gliding (glide.ts), 0 to 1. */ at: SharedValue<number>; duration: number; version?: TrackVersion | null; held: boolean; /** Not along with the song, for now. */ pinned?: boolean }) {
  const [part, setPart] = useState(WHOLE);
  const [peaks, setPeaks] = useState<{ id: string; peaks: Float32Array } | null>(null);
  // Drawn as a line there's nothing to see closer.
  const can = useSeekStyle((s) => s.style !== 'line') && duration > CLOSEST * 1.5;
  const on = can && part !== WHOLE;
  const wants = useWaveFollow((s) => s.on);
  const follow = on && wants && !pinned;
  /** An end of the loop is being dragged. */
  const [gripped, grip] = useState(false);
  const still = held || gripped;
  const [strip, setStrip] = useState<Strip | null>(null);

  // Goes along with the song, a page at a time; not after someone who's looking at another part.
  const [seen, setSeen] = useState(position);
  if (seen !== position) {
    setSeen(position);
    const shown = (s: number) => s / duration >= part.from - 1e-4 && s / duration <= part.to;
    const jumped = Math.abs(position - seen) > JUMP;
    if (on && !follow && !held && !shown(position) && (jumped || shown(seen))) {
      const span = part.to - part.from;
      setPart(place(position / duration - span * (jumped ? 0.3 : 0.06), span));
    }
  }

  if (follow && !still) {
    const span = part.to - part.from;
    const want = place(position / duration - span / 2, span);
    if (Math.abs(want.from - part.from) > 1e-6) setPart(want);
  }
  if (follow && (!strip || outside(strip, part))) setStrip(stripFor(part));
  if (!follow && strip) setStrip(null);

  /** What's shown at this very moment. (`part` follows the song a few times a second.) */
  const exact = () => {
    const span = part.to - part.from;
    return follow && !still ? place(at.get() - span / 2, span) : part;
  };

  const id = version?.id;
  useEffect(() => {
    if (!on || !version || peaks?.id === version.id) return;
    let alive = true;
    void detailOf(version).then((p) => alive && p && setPeaks({ id: version.id, peaks: p }));
    return () => {
      alive = false;
    };
    // The link to the audio changes now and then; it's the same sound.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, id, peaks?.id]);

  return {
    can,
    on,
    part: on ? part : WHOLE,
    /** It goes along with the song. `still`: not right now, something is being dragged. */
    follow,
    still,
    strip: follow ? strip : null,
    /** Which file it's of. */
    file: id,
    grip,
    peaks: on && peaks && peaks.id === id ? peaks.peaks : null,
    zoom: (by: number, f: number) => can && setPart((p) => zoomed(p, by, follow ? 0.5 : f, duration)),
    /** Going to look somewhere else: then it doesn't follow any more. */
    move: (by: number) => {
      if (!by || !on) return;
      if (!follow) return setPart((p) => (p === WHOLE ? p : moved(p, by)));
      useWaveFollow.getState().set(false);
      setPart(moved(exact(), by));
    },
    /** Along with the song or not. It stays where it is when it stops. */
    setFollow: (yes: boolean) => {
      if (!yes && follow) setPart(exact());
      useWaveFollow.getState().set(yes);
    },
    /** As close as it goes, to where `f` (0 to 1 of the song) can be seen; where it is, if it's that close already. */
    closeTo: (f: number) => {
      const span = Math.min(1, CLOSEST / Math.max(duration, 0.001));
      if (can) setPart((p) => (p !== WHOLE && f >= p.from && f <= p.to ? p : place(f - span * 0.2, span)));
    },
    whole: () => setPart(WHOLE),
    /** As close up as it goes. */
    closest: can && (part.to - part.from) * duration < CLOSEST * 1.001,
    /** Twice as close, or half. Where the song is stays where it is on the screen; when that's not shown, the middle does. */
    step: (closer: boolean) => {
      const f = (position / duration - part.from) / (part.to - part.from);
      if (can) setPart((p) => zoomed(p, closer ? 2 : 0.5, follow || !(f >= 0 && f <= 1) ? 0.5 : f, duration));
    },
    /** In, around where the song is, or all the way out. */
    toggle: () => setPart(on ? WHOLE : place(position / duration - 0.5 / STEP_IN, zoomed(WHOLE, STEP_IN, 0, duration).to)),
  };
}
