// Browser and computer: from the decoded song, which the player keeps in memory.
import { soundStart } from '@shared/bars';

import type { EngineSource } from './engine.types';
import { decoded } from './engine.web';

const PER_SECOND = 1000;

/** To the millisecond, in seconds. Null: silent all the way through. */
export async function soundStartOf(src: EngineSource): Promise<number | null> {
  const audio = await decoded(src);
  const step = audio.sampleRate / PER_SECOND;
  const loud = new Float32Array(Math.ceil(audio.length / step));
  let then = performance.now();
  for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) {
    const x = audio.getChannelData(c);
    for (let b = 0; b < loud.length; b++) {
      for (let i = Math.floor(b * step), end = Math.min(x.length, Math.floor((b + 1) * step)); i < end; i++) {
        const v = Math.abs(x[i]!);
        if (v > loud[b]!) loud[b] = v;
      }
      if (!(b & 1023) && performance.now() - then > 12) {
        await new Promise((r) => setTimeout(r, 0));
        then = performance.now();
      }
    }
  }
  return soundStart(loud, PER_SECOND);
}
