import { analyzeAudio } from '../../modules/pocket-analysis';
import { extOf, PEAK_COUNT } from './source';

const inFlight = new Set<string>();

/** iPhone: compute a missing waveform with AVAudioFile (local file if downloaded, else the stream URL). */
export async function backfillWaveform(uri: string, filename: string): Promise<number[] | null> {
  if (inFlight.has(uri)) return null;
  inFlight.add(uri);
  try {
    return (await analyzeAudio(uri, extOf(filename), PEAK_COUNT))?.peaks ?? null;
  } finally {
    inFlight.delete(uri);
  }
}
