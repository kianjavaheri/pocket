// Native upload sources: files picked from the iOS Files app / share sheet.
import { File, FileMode } from 'expo-file-system';

import { analyzeAudio } from '../../modules/pocket-analysis';

export interface UploadSource {
  name: string;
  size: number;
  mime: string;
  /** Read bytes [start, end) — a Blob on web, bytes on native. */
  readChunk(start: number, end: number): Promise<Blob | Uint8Array>;
  /** Duration + waveform if this platform can decode the file locally. */
  analyze(): Promise<{ durationMs: number; peaks: number[] } | null>;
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
