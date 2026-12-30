// iPhone: measured from the file, which the player keeps on the phone.
import { soundStart } from '@shared/bars';

import { loudnessOf } from '../../modules/pocket-analysis';
import { engine } from './engine';
import type { EngineSource } from './engine.types';

/** To the millisecond, in seconds. Null: silent all the way through. */
export async function soundStartOf(src: EngineSource): Promise<number | null> {
  await engine.prepare(src);
  const uri = src.url.startsWith('file:') ? src.url : engine.localFile(src.id);
  if (!uri) throw new Error('This song isn’t on this iPhone yet.');
  return soundStart(await loudnessOf(uri, 1000), 1000);
}
