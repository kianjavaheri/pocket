// How loud a song is, a hundred times a second: what the waveform is drawn from once it's zoomed in. (The summary
// saved with every version has 200 points for all of it.) Made on this device, and only when it's asked for.
import type { TrackVersion } from '@shared/types';

import { detailFrom } from './detailFrom';

export const DETAIL_RATE = 100;
const KEEP = 6;
const made = new Map<string, Promise<Float32Array | null>>();

/** 0 to 1, where 1 is its loudest moment. Null when it can't be read here. */
export function detailOf(v: TrackVersion): Promise<Float32Array | null> {
  let job = made.get(v.id);
  if (!job) {
    job = detailFrom({ id: v.id, url: v.url, filename: v.filename }).catch(() => null);
    made.set(v.id, job);
    // Offline just now, perhaps: the next time it's tried again.
    void job.then((d) => d ?? made.delete(v.id));
    if (made.size > KEEP) made.delete(made.keys().next().value!);
  }
  return job;
}
