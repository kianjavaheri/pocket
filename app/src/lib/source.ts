// Native upload sources: files picked from the iOS Files app / share sheet.
import { fetch } from 'expo/fetch';
import { File, FileMode } from 'expo-file-system';

import type { AudioAnalysis, BarInfo, Track } from '@shared/types';

import { analyzeAudio } from '../../modules/pocket-analysis';

export interface LocalAnalysis {
  durationMs: number;
  peaks: number[];
  /** Tempo, key, loudness, format — absent when the platform couldn't measure them. */
  analysis?: AudioAnalysis | null;
}

/** Everything a file says about itself that could be read here. */
export type Measured = Partial<LocalAnalysis> & { bars?: BarInfo | null };

export interface UploadSource {
  name: string;
  size: number;
  mime: string;
  /** Native: where the file is, so it can be copied without reading it into memory. */
  uri?: string;
  /** Read bytes [start, end) — a Blob on web, bytes on native. */
  readChunk(start: number, end: number): Promise<Blob | Uint8Array>;
  /** Duration, waveform and audio features if this platform can decode the file locally. */
  analyze(): Promise<LocalAnalysis | null>;
  /** Render date (ms) for back-catalog imports; the server files the version by it. */
  exportedAt?: number;
  /** Called once the server has the file (also when it was skipped as a duplicate). */
  onUploaded?: (track: Track) => void;
  /** Asked when its turn comes: the song it's a version of, or that it's a new one whatever it's called. */
  place?: () => Promise<{ trackId?: string; newSong?: string }>;
  /** Called when it failed or was cancelled instead. A failed one can be retried from the list. */
  onDropped?: (why: 'failed' | 'cancelled') => void;
  /** Runs right before uploading (and again on a retry). Throws an error named "SourceChanged" if the file isn't what it was; it's then dropped quietly. */
  prepare?: () => Promise<void>;
  /** Same file as another source with this key: a new try replaces the failed one in the list. */
  key?: string;
  /** Deletes the temporary copy it reads from, once it's no longer needed. */
  dispose?: () => void;
  /** Bars and sections, when whoever made the file knows them (a piece cut from a song). */
  bars?: BarInfo | null;
  /** A new song with this title, even when the name looks like another song's version or stem. */
  newSong?: string;
  /** Part of a big batch: no per-file toasts. */
  quiet?: boolean;
}

export const PEAK_COUNT = 200;

export const extOf = (filename: string) => (filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '');

export function fromUri(uri: string, name: string, mime: string | undefined, size?: number): UploadSource {
  const file = new File(uri);
  return {
    name,
    size: size ?? file.size ?? 0,
    mime: mime ?? 'audio/wav',
    uri,
    async readChunk(start, end) {
      const handle = file.open(FileMode.ReadOnly);
      try {
        handle.offset = start;
        return await handle.readBytes(end - start);
      } finally {
        handle.close();
      }
    },
    // AVAudioFile on a background thread (local module): ~0.3s for a typical bounce.
    analyze: () => analyzeAudio(uri, extOf(name), PEAK_COUNT),
  };
}

export function fromBrowserFile(_file: unknown): UploadSource {
  throw new Error('Browser files are only available on web');
}

/** Bytes [start, end) of a file on this device or a stream URL. */
export async function bytesOf(url: string, start: number, end: number): Promise<Uint8Array> {
  if (!/^https?:/.test(url)) return (await fromUri(url, '', undefined).readChunk(start, end)) as Uint8Array;
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
  // Anything else would be the whole song.
  if (res.status !== 206) throw new Error('No partial content');
  return new Uint8Array(await res.arrayBuffer());
}
