// Browser and computer: files at another speed with the pitch they have. That takes a moment to work out, so it's done once for a
// whole file and kept for as long as a clip uses it. (With the pitch going along nothing has to be made for playing.)
import * as E from '@shared/edit';
import { stretch } from '@shared/speed';

import { breather, bufferOf } from '@/lib/breathe';
import { sourceOf } from './sources';

const made = new Map<string, { job: Promise<AudioBuffer>; buffer?: AudioBuffer }>();
const keyOf = (src: string, speed: number) => `${speed} ${src}`;
/** One at a time. */
let working: Promise<unknown> = Promise.resolve();

export function sped(src: string, speed: number): Promise<AudioBuffer> {
  const key = keyOf(src, speed);
  const hit = made.get(key);
  if (hit) return hit.job;
  const { buffer } = sourceOf(src);
  const entry = {} as { job: Promise<AudioBuffer>; buffer?: AudioBuffer };
  entry.job = working.then(async () => {
    if (made.get(key) !== entry) throw new Error('Not needed any more');
    return (entry.buffer = await bufferOf(buffer, (channels) => stretch(channels, buffer.sampleRate, speed, breather())));
  });
  working = entry.job.catch(() => made.get(key) === entry && made.delete(key));
  made.set(key, entry);
  return entry.job;
}

const usedBy = (edit: E.Edit) => edit.clips.filter((c) => !c.muted && c.keepPitch && E.speedOf(c) !== 1);
/** What a segment plays from, if it's there. */
export const spedNow = (src: string, speed: number) => made.get(keyOf(src, speed))?.buffer;
/** What still has to be worked out before these clips can be heard. What no clip needs any more goes. */
export function spedFor(edit: E.Edit): Promise<unknown> | null {
  const used = usedBy(edit);
  const keys = new Set(used.map((c) => keyOf(c.src, E.speedOf(c))));
  for (const key of made.keys()) if (!keys.has(key)) made.delete(key);
  const missing = used.filter((c) => !spedNow(c.src, E.speedOf(c)));
  return missing.length ? Promise.all(missing.map((c) => sped(c.src, E.speedOf(c)))) : null;
}
