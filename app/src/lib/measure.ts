import { readWavBars } from '@shared/bars';
import type { TrackVersion } from '@shared/types';

import type { VersionPatch } from './api';
import type { LocalAnalysis, Measured, UploadSource } from './source';

/** What a local measurement adds to a version that's missing a waveform or audio features. */
export function patchFrom(v: TrackVersion, a: LocalAnalysis): VersionPatch {
  return {
    ...(!v.peaks && a.peaks.length ? { peaks: a.peaks } : {}),
    ...(!v.analyzed && a.analysis ? { analysis: a.analysis } : {}),
  };
}

export const isWav = (name: string) => /\.(wav|wave)$/i.test(name);
const toBytes = async (c: Blob | Uint8Array) => (c instanceof Uint8Array ? c : new Uint8Array(await c.arrayBuffer()));

/** Everything a new file says about itself. Whatever can't be read is left out. */
export async function measureFile(source: UploadSource): Promise<Measured> {
  const [a, bars] = await Promise.all([
    source.analyze().catch(() => null),
    source.bars ?? (isWav(source.name) ? readWavBars(source.size, async (s, e) => toBytes(await source.readChunk(s, e))).catch(() => null) : null),
  ]);
  return { ...a, bars };
}
