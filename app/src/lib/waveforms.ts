import { Platform } from 'react-native';

import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { persistVersionPatch } from '@/stores/player';
import { backfillWaveform } from './backfill';

const tried = new Set<string>();
let running = false;

/**
 * Fill in waveforms the library is missing (e.g. a file uploaded before the phone could analyze
 * audio). Desktop/web decode from the stream; the phone only uses files already downloaded, so it
 * never spends cellular data just to draw bars. Results are saved, so every device gets them.
 */
export async function backfillLibrary() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const files = useDownloads.getState().files;
      const next = useLibrary
        .getState()
        .tracks.map((t) => ({ trackId: t.id, v: t.currentVersion }))
        .find(({ v }) => v && !v.peaks && !tried.has(v.id) && (Platform.OS === 'web' || files[v.id]));
      if (!next?.v) break;
      const v = next.v;
      tried.add(v.id);
      const peaks = await backfillWaveform(Platform.OS === 'web' ? v.url : files[v.id]!, v.filename);
      if (peaks) await persistVersionPatch(next.trackId, v.id, { peaks });
    }
  } finally {
    running = false;
  }
}
