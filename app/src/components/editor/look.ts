// Drawing and writing down what's in the editor, for both of its versions.
import type * as E from '@shared/edit';

import type { SavedSource } from './sources';

/** 1:07, or 1:07.25 with two places. */
export function clock(t: number, places = 0): string {
  const f = 10 ** places;
  const n = Math.round(Math.max(0, t) * f);
  const s = Math.floor(n / f);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}${places ? `.${String(n % f).padStart(places, '0')}` : ''}`;
}

/** A clip as a waveform, `w` wide from `x` in a drawing 100 high: for a project's card. */
export function wavePath(src: SavedSource, c: E.Clip, x: number, w: number): string {
  if (!src.shape?.length || !src.frames) return `M${x} 48h${w}v4h${-w}z`;
  const n = Math.max(2, Math.round(w / 5));
  const top: string[] = [];
  const under: string[] = [];
  for (let i = 0; i < n; i++) {
    const at = (f: number) => Math.floor(((c.in + (c.out - c.in) * f) / src.frames!) * src.shape!.length);
    const loud = Math.max(1, ...src.shape.slice(at(i / n), Math.max(at(i / n) + 1, at((i + 1) / n)))) * Math.min(1, c.gain);
    const px = (x + (w * i) / (n - 1)).toFixed(1);
    top.push(`${px} ${(50 - loud * 0.4).toFixed(1)}`);
    under.unshift(`${px} ${(50 + loud * 0.4).toFixed(1)}`);
  }
  return `M${[...top, ...under].join('L')}z`;
}

/** When it was saved. */
export function when(t: number) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(new Date(t))) / 86_400_000);
  if (ago <= 0) return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return ago === 1 ? 'Yesterday' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The volume slider, in decibels. All the way down is silent. */
export const DB_MIN = -40;
export const DB_MAX = 12;
export const toDb = (gain: number) => (gain > 0 ? Math.max(DB_MIN, 20 * Math.log10(gain)) : DB_MIN);
export const toGain = (db: number) => (db <= DB_MIN ? 0 : Math.abs(db) < 0.05 ? 1 : 10 ** (db / 20));
