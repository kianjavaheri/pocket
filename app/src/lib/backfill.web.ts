// Web/desktop: measure a file the library is missing data for (e.g. imported on an older build).
import type { LocalAnalysis } from './source';
import { analyzeFile } from './source.web';

const inFlight = new Set<string>();

export async function backfillAnalysis(url: string, _filename?: string): Promise<LocalAnalysis | null> {
  if (inFlight.has(url)) return null;
  inFlight.add(url);
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await analyzeFile(await res.blob());
  } catch {
    return null;
  } finally {
    inFlight.delete(url);
  }
}
