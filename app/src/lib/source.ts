// Native upload sources: files picked from the iOS Files app / share sheet.
import { File, FileMode } from 'expo-file-system';

import type { AudioAnalysis } from '@shared/types';

import { analyzeAudio } from '../../modules/pocket-analysis';

export interface LocalAnalysis {
  durationMs: number;
  peaks: number[];
  /** Tempo, key, loudness, format — absent when the platform couldn't measure them. */
  analysis?: AudioAnalysis | null;
}

export interface UploadSource {
  name: string;
  size: number;
  mime: string;
  /** Read bytes [start, end) — a Blob on web, bytes on native. */
  readChunk(start: number, end: number): Promise<Blob | Uint8Array>;
  /** Duration, waveform and audio features if this platform can decode the file locally. */
  analyze(): Promise<LocalAnalysis | null>;
  /** Render date (ms) for back-catalog imports; the server files the version by it. */
  exportedAt?: number;
  /** Called once the server has the file (also when it was skipped as a duplicate). */
  onUploaded?: () => void;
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
