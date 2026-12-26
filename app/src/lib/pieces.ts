// The pieces a song is chopped into: always in order, end to end, covering all of it.
import type { SongMarker } from '@shared/types';

export interface Piece {
  id: number;
  start: number;
  end: number;
  /** Typed by hand. Otherwise it's named after its section, or numbered. */
  name?: string;
  /** Left out when saving. */
  skip?: boolean;
}

/** Shorter than this can't be played on a loop, or heard. */
export const MIN_PIECE = 0.25;
export const MAX_PIECES = 100;

let ids = 0;
export const wholeSong = (duration: number): Piece[] => [{ id: ++ids, start: 0, end: duration }];

/** Cuts at each of these moments. Ones too close to another cut or an end are ignored. */
export function splitAt(pieces: Piece[], times: number[]): Piece[] {
  let out = pieces;
  for (const t of times) {
    const i = out.findIndex((p) => t - p.start >= MIN_PIECE && p.end - t >= MIN_PIECE);
    if (i < 0 || out.length >= MAX_PIECES) continue;
    const p = out[i]!;
    out = [...out.slice(0, i), { ...p, end: t }, { id: ++ids, start: t, end: p.end, skip: p.skip }, ...out.slice(i + 1)];
  }
  return out;
}

/** Takes away the cut before a piece. */
export function joinBefore(pieces: Piece[], id: number): Piece[] {
  const i = pieces.findIndex((p) => p.id === id);
  if (i < 1) return pieces;
  const [a, b] = [pieces[i - 1]!, pieces[i]!];
  return [...pieces.slice(0, i - 1), { ...a, end: b.end, skip: a.skip && b.skip }, ...pieces.slice(i + 1)];
}

/** What each piece is called: no two the same, since they become files and songs. */
export function pieceNames(pieces: Piece[], title: string, sections: SongMarker[]): string[] {
  const used = new Set<string>();
  return pieces.map((p, i) => {
    const section = sections.find((m) => m.name && Math.abs(m.atMs / 1000 - p.start) < 0.05)?.name;
    const base = p.name?.trim() || (section ? `${title} ${section}` : `${title} part ${i + 1}`);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}
