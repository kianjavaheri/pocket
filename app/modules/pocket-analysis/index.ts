import { requireOptionalNativeModule } from 'expo-modules-core';

type Native = { analyze(uri: string, ext: string, count: number): Promise<{ durationMs: number; peaks: number[] }> };

// Optional so a JS bundle that's newer than the installed native build degrades to "no waveform".
const native = requireOptionalNativeModule<Native>('PocketAnalysis');

export const analysisAvailable = !!native;

/** Duration + normalized waveform peaks for a local or remote audio file, or null if unavailable. */
export async function analyzeAudio(uri: string, ext: string, count: number) {
  if (!native) return null;
  try {
    return await native.analyze(uri, ext, count);
  } catch {
    return null;
  }
}
