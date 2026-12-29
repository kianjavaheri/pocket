// Where the waveform's little bars go. With bar lines on it, one starts exactly on each line: a kick on the
// first beat has to stand right behind it, not somewhere around it.

/** Width of one. */
export const SLOT = 3;
/** A song's length is known to the millisecond, so a place in the summary can be this much too early. */
const ROUND = 0.015;
/** From one to the next, more or less: a whole number of them has to fit between two lines. */
const PITCH = 5;

export interface Slots {
  pitch: number;
  /** Left edge and height (0..1) of each. */
  slots: { x: number; v: number }[];
}

/**
 * `lines`: where the first line is and how far they're apart, as parts of the width. `part`: which part of the
 * summary is shown (zoomed in); the bars then belong to a place in the song, so they don't flicker as it moves.
 */
export function waveSlots(peaks: ArrayLike<number> | null, width: number, lines?: { first: number; step: number } | null, part = { from: 0, to: 1 }): Slots {
  if (!(width > SLOT)) return { pitch: PITCH, slots: [] };
  let pitch: number;
  let x = 0;
  if (lines && lines.step * width >= PITCH) {
    const between = lines.step * width;
    pitch = between / Math.max(1, Math.round(between / PITCH));
    x = (((lines.first * width) % pitch) + pitch) % pitch;
    // One more in front of the first line, where it fits.
    if (x > pitch - 0.5) x -= pitch;
  } else if (part.to - part.from < 1) {
    pitch = PITCH;
    x = (((-part.from / (part.to - part.from)) * width) % pitch) + pitch;
    if (x > pitch - 0.5) x -= pitch;
  } else {
    // From edge to edge.
    pitch = (width - SLOT) / Math.max(1, Math.round((width - SLOT) / PITCH));
  }
  const n = peaks?.length ?? 0;
  const slots: Slots['slots'] = [];
  const index = (at: number) => Math.floor((part.from + (at / width) * (part.to - part.from)) * n + ROUND);
  for (; x + SLOT <= width + 0.75; x += pitch) {
    let v = 0.08;
    if (peaks && n) {
      // A piece of the summary that a line runs through belongs to what's behind the line.
      const a = Math.min(n - 1, Math.max(0, index(x)));
      const b = Math.max(a + 1, Math.min(n, index(x + pitch)));
      v = 0.06;
      for (let i = a; i < b; i++) v = Math.max(v, peaks[i] ?? 0);
    }
    slots.push({ x, v });
  }
  return { pitch, slots };
}
