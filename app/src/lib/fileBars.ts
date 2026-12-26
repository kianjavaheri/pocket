// Tempo and sections written in a WAV export (see shared/bars.ts), for songs that were already here.
// New files are read while uploading (measure.ts).
import { type BarInfo, type TrackVersion } from '@shared/types';
import { NO_BARS, readWavBars } from '@shared/bars';

import { useDownloads } from '@/stores/downloads';
import { api } from './api';
import { engine } from './engine';
import { isWav } from './measure';
import { bytesOf } from './source';

const reading = new Set<string>();
/** Read, but the server is too old to keep them. */
const unsaved = new Map<string, BarInfo>();

/** Reads the bars of a WAV that hasn't been looked at yet, and saves them. Null: nothing to do, or it couldn't be reached. */
export async function fillBars(trackId: string, v: TrackVersion): Promise<TrackVersion | null> {
  if (v.bars || !isWav(v.filename) || reading.has(v.id)) return null;
  const known = unsaved.get(v.id);
  if (known) return { ...v, bars: known };
  reading.add(v.id);
  try {
    const url = engine.localFile(v.id) ?? useDownloads.getState().localUri(v.id) ?? v.url;
    const bars: BarInfo = (await readWavBars(v.sizeBytes, (s, e) => bytesOf(url, s, e))) ?? NO_BARS;
    const saved = await api.patchVersion(trackId, v.id, { fileBars: bars });
    // An older server doesn't keep them: use them anyway while the app is open.
    if (!saved.bars) unsaved.set(v.id, bars);
    return { ...saved, bars: saved.bars ?? bars };
  } catch {
    // Offline, most likely: next time.
    return null;
  } finally {
    reading.delete(v.id);
  }
}
