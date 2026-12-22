import { Platform } from 'react-native';

import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { persistVersionPatch } from '@/stores/player';
import { backfillAnalysis } from './backfill';
import { isDesktop } from './desktop';
import { patchFrom } from './measure';

const tried = new Set<string>();
let running = false;

/**
 * Fill in waveforms and tempo/key/loudness the library is missing (files uploaded before a device
 * could measure them). Desktop decodes from the stream; a plain browser only does it for missing
 * waveforms; the phone only uses files already downloaded, so it never spends cellular data on
 * this. Results are saved, so every device gets them.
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
        .find(({ v }) => {
          if (!v || tried.has(v.id) || (v.peaks && v.analyzed)) return false;
          if (Platform.OS !== 'web') return !!files[v.id] || v.url.startsWith('file:');
          return isDesktop || !v.peaks;
        });
      if (!next?.v) break;
      const v = next.v;
      tried.add(v.id);
      const a = await backfillAnalysis(Platform.OS === 'web' ? v.url : (files[v.id] ?? v.url), v.filename);
      const patch = a && patchFrom(v, a);
      if (patch && Object.keys(patch).length) await persistVersionPatch(next.trackId, v.id, patch);
    }
  } finally {
    running = false;
  }
}
