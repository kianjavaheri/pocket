import { mainColor } from '@/lib/mainColor';

const SIDE = 32;

/** The color of the image at this address. Null when it can't be read. */
export async function readCover(url: string): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, SIDE, SIDE);
    return mainColor(g.getImageData(0, 0, SIDE, SIDE).data);
  } catch {
    return null;
  }
}
