import type { TrackVersion } from '@shared/types';

import type { VersionPatch } from './api';
import type { LocalAnalysis } from './source';

/** What a local measurement adds to a version that's missing a waveform or audio features. */
export function patchFrom(v: TrackVersion, a: LocalAnalysis): VersionPatch {
  return {
    ...(!v.peaks && a.peaks.length ? { peaks: a.peaks } : {}),
    ...(!v.analyzed && a.analysis ? { analysis: a.analysis } : {}),
  };
}
