// The color of a song's cover, for behind the top of its page.
import { useEffect, useState } from 'react';

import { colors, monogram } from '@/theme';

/** By image, without the signature that changes with every load. Null: it couldn't be read. */
const known = new Map<string, string | null>();
const keyOf = (url: string) => url.split('?')[0]!;
const SIDE = 32;

type Rgb = [number, number, number];
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const rgb = (c: string): Rgb => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as Rgb;

/** `share` of one color over the page's. */
export const over = (color: string, share: number) => {
  const page = rgb(colors.bg);
  return hex(rgb(color).map((v, i) => v * share + page[i]! * (1 - share)) as Rgb);
};

/** The color there's most of, where strong colors count for more than gray, black and white. */
export function mainColor(px: ArrayLike<number>): string {
  const bins = Array.from({ length: 13 }, () => ({ weight: 0, sum: [0, 0, 0] as Rgb }));
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    const c: Rgb = [px[i]!, px[i + 1]!, px[i + 2]!];
    const max = Math.max(...c);
    const min = Math.min(...c);
    const chroma = (max - min) / 255;
    const d = max - min || 1;
    const hue = max === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    // The last one is for what has no color to speak of.
    const bin = bins[chroma < 0.08 ? 12 : Math.floor(hue * 2) % 12]!;
    const weight = chroma < 0.08 ? 0.03 : chroma * chroma + 0.02;
    bin.weight += weight;
    c.forEach((v, j) => (bin.sum[j]! += v * weight));
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (!best.weight) return '#8A8A90';
  return even(best.sum.map((v) => v / best.weight) as Rgb);
}

/** As light and as strong as the colors of the covers with a letter, so white letters can be read on all of them. */
function even(c: Rgb): string {
  const max = Math.max(...c);
  const min = Math.min(...c);
  const mid = (max + min) / 2;
  if (max - min < 14) return '#8A8A90';
  // Scaled around its middle to a fixed lightness, with the spread kept within bounds.
  const spread = Math.min(1, ((max - min) / 255 / (1 - Math.abs((2 * mid) / 255 - 1) || 1)) * 1.1);
  const lightness = 0.66;
  const reach = Math.min(0.75, Math.max(0.3, spread)) * (1 - Math.abs(2 * lightness - 1)) * 255;
  return hex(c.map((v) => Math.max(0, Math.min(255, lightness * 255 + ((v - mid) / (max - min)) * reach))) as Rgb);
}

async function read(url: string): Promise<string | null> {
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

/** Null while an image is being looked at, or when it can't be. */
export function useCoverColor({ title, coverUrl }: { title: string; coverUrl: string | null }): string | null {
  const key = coverUrl ? keyOf(coverUrl) : null;
  const [found, setFound] = useState(() => ({ key, color: (key && known.get(key)) ?? null }));
  useEffect(() => {
    if (!coverUrl || !key || (found.key === key && found.color)) return;
    let alive = true;
    void (async () => {
      const color = known.get(key) ?? (await read(coverUrl));
      known.set(key, color);
      if (alive) setFound({ key, color });
    })();
    return () => {
      alive = false;
    };
  }, [coverUrl, key, found]);
  if (!key) return monogram(title).tint;
  return found.key === key ? found.color : null;
}
