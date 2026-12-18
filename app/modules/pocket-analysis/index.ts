import type { AudioAnalysis } from '@shared/types';
import { requireOptionalNativeModule } from 'expo-modules-core';

type Result = { durationMs: number; peaks: number[]; analysis?: AudioAnalysis };
type Native = { analyze(uri: string, ext: string, count: number): Promise<Result> };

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
