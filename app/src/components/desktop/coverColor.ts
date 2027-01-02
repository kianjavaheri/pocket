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
  [200, 0.6],
  [120, 0.52],
  [88, 0.47],
  [64, 0.37],
  [40, 0.2],
  [18, 0.05],
  [0, 0],
];
/** `TOP` is in pixels from the end: however high it is, the last buttons and tags are on the color. `scale`: for a small picture of it. */
export const coverFade = (color: string, scale = 1) => `linear-gradient(${over(color, 0.74)}, ${TOP.map(([from, share]) => `${over(color, share)} calc(100% - ${from * scale}px)`).join(', ')})`;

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
