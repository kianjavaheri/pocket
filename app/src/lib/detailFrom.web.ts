// Browser and computer: from the decoded song, which the player keeps in memory.
import { decoded } from './engine.web';
import type { EngineSource } from './engine.types';

export async function detailFrom(src: EngineSource): Promise<Float32Array | null> {
  const audio = await decoded(src);
  const step = audio.sampleRate / 100;
  const out = new Float32Array(Math.ceil(audio.length / step));
  let top = 1e-6;
  let then = performance.now();
  for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) {
    const samples = audio.getChannelData(c);
    for (let b = 0; b < out.length; b++) {
      let max = out[b]!;
      for (let i = Math.floor(b * step), end = Math.min(samples.length, Math.floor((b + 1) * step)); i < end; i++) {
        const v = Math.abs(samples[i]!);
        if (v > max) max = v;
      }
      out[b] = max;
      if (max > top) top = max;
      if (!(b & 255) && performance.now() - then > 12) {
        await new Promise((r) => setTimeout(r, 0));
        then = performance.now();
      }
    }
  }
  return out.map((v) => v / top);
}
