// Zooming in on the waveform: which part of the song is shown.
import type { TrackVersion } from '@shared/types';
import { useEffect, useState } from 'react';

import { detailOf } from '@/lib/detail';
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

export type WaveView = ReturnType<typeof useWaveView>;

/** Kept while versions of the song are compared. `held`: a finger is on it. */
export function useWaveView({ position, duration, version, held }: { position: number; duration: number; version?: TrackVersion | null; held: boolean }) {
  const [part, setPart] = useState(WHOLE);
  const [peaks, setPeaks] = useState<{ id: string; peaks: Float32Array } | null>(null);
  // Drawn as a line there's nothing to see closer.
  const can = useSeekStyle((s) => s.style !== 'line') && duration > CLOSEST * 1.5;
  const on = can && part !== WHOLE;

  // Goes along with the song, a page at a time; not after someone who's looking at another part.
  const [seen, setSeen] = useState(position);
  if (seen !== position) {
    setSeen(position);
    const shown = (s: number) => s / duration >= part.from - 1e-4 && s / duration <= part.to;
    const jumped = Math.abs(position - seen) > JUMP;
    if (on && !held && !shown(position) && (jumped || shown(seen))) {
      const span = part.to - part.from;
      setPart(place(position / duration - span * (jumped ? 0.3 : 0.06), span));
    }
  }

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
    peaks: on && peaks && peaks.id === id ? peaks.peaks : null,
    zoom: (by: number, f: number) => can && setPart((p) => zoomed(p, by, f, duration)),
    move: (by: number) => setPart((p) => (p === WHOLE ? p : moved(p, by))),
    /** In, around where the song is, or all the way out. */
    toggle: () => setPart(on ? WHOLE : place(position / duration - 0.5 / STEP_IN, zoomed(WHOLE, STEP_IN, 0, duration).to)),
  };
}
