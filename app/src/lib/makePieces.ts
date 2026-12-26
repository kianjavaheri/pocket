import { stripAudioExt, type TrackVersion } from '@shared/types';
import { cut, cutBars, secondsOf } from '@shared/wav';

import type { UploadSource } from './source';
import { newFile } from './wavFiles';
import type { OpenFile } from './wavFiles.types';

export interface Cut {
  name: string;
  start: number;
  end: number;
}

/** Writes parts of an opened version as files of their own, with their bars and sections. */
export async function makePieces(file: OpenFile, v: TrackVersion, cuts: Cut[]): Promise<UploadSource[]> {
  const out: UploadSource[] = [];
  const length = (v.durationMs ?? 0) / 1000;
  try {
    for (const c of cuts) {
      // "The end" is the file's own: the length we know is rounded.
      const end = length && c.end >= length - 0.002 ? secondsOf(file.wav) : c.end;
      const made = await newFile(`${c.name}.wav`, cut(file, c.start, end));
      out.push({ ...made, bars: cutBars(v, c.start, end) });
    }
    return out;
  } catch (e) {
    out.forEach((s) => s.dispose?.());
    throw e;
  }
}

export const trimmedName = (filename: string) => `${stripAudioExt(filename).replace(/ trimmed$/i, '')} trimmed`;
