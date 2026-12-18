import { analyzeAudio } from '../../modules/pocket-analysis';
import { extOf, PEAK_COUNT, type LocalAnalysis } from './source';

const inFlight = new Set<string>();

/** iPhone: measure a file with AVAudioFile (local file if downloaded, else the stream URL). */
export async function backfillAnalysis(uri: string, filename: string): Promise<LocalAnalysis | null> {
  if (inFlight.has(uri)) return null;
  inFlight.add(uri);
  try {
    return await analyzeAudio(uri, extOf(filename), PEAK_COUNT);
  } finally {
    inFlight.delete(uri);
  }
}
