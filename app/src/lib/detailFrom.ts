// iPhone: measured from the file, which the player keeps on the phone.
import { loudnessOf } from '../../modules/pocket-analysis';
import { engine } from './engine';
import type { EngineSource } from './engine.types';

export async function detailFrom(src: EngineSource): Promise<Float32Array | null> {
  await engine.prepare(src);
  const uri = src.url.startsWith('file:') ? src.url : engine.localFile(src.id);
  return uri ? Float32Array.from(await loudnessOf(uri, 100), (v) => v / 255) : null;
}
