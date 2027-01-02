// Bars instead of time, on the track's ruler and its clock.
import { barAt, barStart, type Grid, gridOf } from '@shared/bars';
import * as E from '@shared/edit';
import { cutBars } from '@shared/wav';

import { kv } from '@/lib/storage';
import { sourceOf } from './sources';
import { useEditor } from './store';

export interface EditGrid extends Grid {
  /** Quarter notes in a bar. */
  beats: number;
}

const KEY = 'pocket.editorBars';
void kv.get<boolean>(KEY).then((on) => on && useEditor.setState({ bars: true }));
export function toggleBars() {
  const bars = !useEditor.getState().bars;
  useEditor.setState({ bars });
  void kv.set(KEY, bars);
}

let known: { edit: E.Edit | null; grid: EditGrid | null } = { edit: null, grid: null };
/**
 * What to count with: the bars of the whole track, or those of the first clip that has any when they don't all line up.
 * Null when no clip knows its tempo.
 */
export function gridOfEdit(edit: E.Edit): EditGrid | null {
  if (known.edit !== edit) known = { edit, grid: find(edit) };
  return known.grid;
}
function find(edit: E.Edit): EditGrid | null {
  const all = E.barsOf(edit, sourceOf);
  const g = all && gridOf({ bpm: all.bpm, bpmManual: false, bars: all });
  if (g) return { ...g, beats: all.beats };
  for (const c of [...edit.clips].sort((a, b) => E.laneOf(a) - E.laneOf(b) || a.at - b.at)) {
    const { rate, timed } = sourceOf(c.src);
    const bars = E.barsAt(cutBars(timed, c.in / rate, c.out / rate), E.speedOf(c));
    const own = bars && gridOf({ bpm: bars.bpm, bpmManual: false, bars });
    if (own) return { start: own.start + c.at, bar: own.bar, beats: bars.beats };
  }
  return null;
}

/** "12.3": the third beat of bar 12. */
export function barClock(g: EditGrid, t: number): string {
  const bar = barAt(g, t);
  const beat = Math.floor(((Math.max(0, t - barStart(g, bar)) + 0.005) / g.bar) * g.beats) + 1;
  return `${bar}.${Math.min(beat, Math.ceil(g.beats))}`;
}

/** The lines of a ruler from `from` to `to`, at least `room` seconds between two labels. `label` null: a small line. */
export function* barLines(g: EditGrid, from: number, to: number, room: number): Generator<{ t: number; label: string | null }> {
  const beat = g.bar / g.beats;
  if (room <= g.bar / 2) {
    // Beats, or sixteenths when there's room for those.
    const part = room <= beat / 4 ? 4 : 1;
    for (let bar = Math.floor((from - g.start) / g.bar) + 1; ; bar++) {
      const start = barStart(g, bar);
      if (start > to) return;
      for (let k = 0; k < g.beats * part; k++) {
        const name = !k ? `${bar}` : k % part ? `${bar}.${Math.floor(k / part) + 1}.${(k % part) + 1}` : `${bar}.${k / part + 1}`;
        const named = part === 4 || beat >= room || !k || (g.beats === 4 && k === 2);
        yield { t: start + (k * beat) / part, label: named ? name : null };
      }
    }
  }
  let step = 1;
  while (step * g.bar < room) step *= 2;
  // Bar 1, 5, 9…: that's where parts of a song begin.
  const small = step >= 4 ? step / 4 : step === 2 ? 1 : 0;
  for (let i = Math.floor((from - g.start) / (step * g.bar)); ; i++) {
    const bar = i * step + 1;
    const t = barStart(g, bar);
    if (t > to) return;
    yield { t, label: `${bar}` };
    if (small) for (let k = small; k < step; k += small) yield { t: barStart(g, bar + k), label: null };
    else for (let k = 1; k < g.beats; k++) yield { t: t + k * beat, label: null };
  }
}
