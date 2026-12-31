// The color of a song's cover, for behind the top of its page.
import { useEffect, useState } from 'react';

import { hex, rgb, type Rgb } from '@/lib/mainColor';
import { colors, monogram } from '@/theme';
import { readCover } from './readCover';

/** By image, without the signature that changes with every load. Null: it couldn't be read. */
const known = new Map<string, string | null>();
const keyOf = (url: string) => url.split('?')[0]!;

/** `share` of one color over the page's. */
export const over = (color: string, share: number) => {
  const page = rgb(colors.bg);
  return hex(rgb(color).map((v, i) => v * share + page[i]! * (1 - share)) as Rgb);
};

/**
 * The top of a song's page on a computer (and of the page a link opens: api/src/share/page.css). Full behind the cover and the
 * title, and softly gone before the waveform: nearly black color behind that looks dirty.
 */
const TOP: [number, number][] = [
  [0, 0.74],
  [0.42, 0.58],
  [0.54, 0.51],
  [0.65, 0.39],
  [0.77, 0.23],
  [0.88, 0.08],
  [0.95, 0.015],
  [1, 0],
];
export const coverFade = (color: string) => `linear-gradient(${TOP.map(([at, share]) => `${over(color, share)} ${at * 100}%`).join(', ')})`;

/** The color itself, partly see-through. */
export const veil = (color: string, share: number) => `${color}${Math.round(share * 255).toString(16).padStart(2, '0')}`;

/** Null while an image is being looked at, or when it can't be. */
export function useCoverColor({ title, coverUrl }: { title: string; coverUrl: string | null }): string | null {
  const key = coverUrl ? keyOf(coverUrl) : null;
  const [found, setFound] = useState(() => ({ key, color: (key && known.get(key)) ?? null }));
  useEffect(() => {
    if (!coverUrl || !key || (found.key === key && (found.color || known.has(key)))) return;
    let alive = true;
    void (async () => {
      const color = known.has(key) ? known.get(key)! : await readCover(coverUrl);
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
