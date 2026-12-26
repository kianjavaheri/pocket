import type { AudioAnalysis } from '@shared/types';
import { requireOptionalNativeModule } from 'expo-modules-core';

type Result = { durationMs: number; peaks: number[]; analysis?: AudioAnalysis };
type Native = {
  analyze(uri: string, ext: string, count: number): Promise<Result>;
  /** Missing from older native builds. */
  toWav?(source: string, dest: string, bits: number): Promise<void>;
};

// Optional so a JS bundle that's newer than the installed native build degrades to "no waveform".
const native = requireOptionalNativeModule<Native>('PocketAnalysis');

export const analysisAvailable = !!native;

/**
 * Duration, normalized waveform peaks and audio features (tempo, key, loudness) for a local or
 * remote audio file, or null if unavailable. Older native builds return no `analysis`.
 */
export async function analyzeAudio(uri: string, ext: string, count: number): Promise<Result | null> {
  if (!native) return null;
  try {
    return await native.analyze(uri, ext, count);
  } catch {
    return null;
  }
}

/** Writes the sound of an audio or video file on this device as a WAV at `dest`. */
export async function convertToWav(source: string, dest: string, bits: 16 | 24): Promise<void> {
  if (!native?.toWav) throw new Error('Update Pocket on this iPhone to do that.');
  await native.toWav(source, dest, bits);
}
