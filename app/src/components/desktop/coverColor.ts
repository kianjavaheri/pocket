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
