import { Image } from 'expo-image';

import { blurhashPixels, mainColor } from '@/lib/mainColor';

/** The color of the image at this address. Null when it can't be read. On an iPhone, from a tiny blurred copy of it. */
export async function readCover(url: string): Promise<string | null> {
  try {
    const hash = await Image.generateBlurhashAsync(url, [6, 6]);
    return hash ? mainColor(blurhashPixels(hash, 24)) : null;
  } catch {
    return null;
  }
}
