// Links in something the owner wrote: finding them, what site they're from, and what they're called there.
import { create } from 'zustand';

import { kv } from './storage';

export type Site = 'youtube' | 'spotify' | 'soundcloud';
export type Part = { text: string } | { link: string };

const LINK = /(?:https?:\/\/|www\.|(?:m\.|music\.)?youtube\.com\/|youtu\.be\/|open\.spotify\.com\/|soundcloud\.com\/)[^\s<>"]+/gi;

/** The words and links of one line, in order. A dot or bracket behind a link belongs to the sentence. */
export function partsOf(line: string): Part[] {
  const out: Part[] = [];
  let at = 0;
  const words = (to: number) => {
    // Right behind a button, a comma would only stand there on its own.
    const text = line.slice(at, to).replace(at ? /^[.,;]+(?=\s|$)/ : /^$/, '').trim();
    if (text) out.push({ text });
  };
  for (const m of line.matchAll(LINK)) {
    if (m.index && /[\w@/.]/.test(line[m.index - 1]!)) continue;
    let raw = m[0].replace(/[.,;:!?'’”]+$/, '');
    while (/[)\]]$/.test(raw) && !/[([]/.test(raw)) raw = raw.slice(0, -1).replace(/[.,;:!?]+$/, '');
    const link = /^https?:/i.test(raw) ? raw : `https://${raw}`;
    if (!urlOf(link)?.hostname.includes('.')) continue;
    words(m.index);
    out.push({ link });
    at = m.index + raw.length;
  }
  words(line.length);
  return out;
}

const urlOf = (link: string) => {
  try {
    return new URL(link);
  } catch {
    return null;
  }
};
export const hostOf = (link: string) => urlOf(link)?.hostname.replace(/^www\./, '') ?? link;

export function siteOf(link: string): Site | null {
  const host = hostOf(link);
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'youtube';
  if (host === 'open.spotify.com') return 'spotify';
  return host === 'soundcloud.com' || host.endsWith('.soundcloud.com') ? 'soundcloud' : null;
}

/** Where a site says what a link is called. These answer apps and browsers directly, and only get the link itself. */
const ASK: Record<Site, string> = {
  youtube: 'https://www.youtube.com/oembed?format=json&url=',
  spotify: 'https://open.spotify.com/oembed?url=',
  soundcloud: 'https://soundcloud.com/oembed?format=json&url=',
};

const KEY = 'pocket.linkTitles';
const MOST = 500;
export const useLinkTitles = create<Record<string, string>>(() => ({}));
const ready = kv.get<Record<string, string>>(KEY).then((kept) => {
  if (kept) useLinkTitles.setState((now) => ({ ...kept, ...now }));
});
const asked = new Set<string>();

/** Finds out what it's called, once. Without an answer (offline, or a private video) it's tried the next time Pocket opens. */
export async function lookUpTitle(link: string) {
  const site = siteOf(link);
  if (!site || asked.has(link)) return;
  asked.add(link);
  await ready;
  if (useLinkTitles.getState()[link]) return;
  try {
    const res = await fetch(ASK[site] + encodeURIComponent(link), { credentials: 'omit' });
    const title = res.ok ? ((await res.json()) as { title?: unknown }).title : null;
    if (typeof title !== 'string' || !title.trim()) return;
    useLinkTitles.setState({ [link]: title.trim().slice(0, 200) });
    await kv.set(KEY, Object.fromEntries(Object.entries(useLinkTitles.getState()).slice(-MOST)));
  } catch {
    if (globalThis.navigator?.onLine === false) asked.delete(link);
  }
}
