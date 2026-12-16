// Web/desktop: compute a missing waveform (e.g. tracks imported on iPhone) and save it for everyone.
import { computePeaks } from './source.web';

const inFlight = new Set<string>();

export async function backfillWaveform(url: string, _filename?: string): Promise<number[] | null> {
  if (inFlight.has(url)) return null;
  inFlight.add(url);
  const ctx = new AudioContext();
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const audio = await ctx.decodeAudioData(await res.arrayBuffer());
    return computePeaks(audio);
  } catch {
    return null;
  } finally {
    void ctx.close();
    inFlight.delete(url);
  }
}
