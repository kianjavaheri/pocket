// Each tab remembers how far down its lists you were (the library, a collection, a tag…). Not a song's page.
import { useLayoutEffect, useState } from 'react';

import { hereOf, useTabs } from './tabs';

/**
 * Which tab and page this is, as "tab|/path" ("place|/path" for a page without one). Switching tabs first changes the tab and then the page, so a new tab
 * only counts once its page is the one that's here.
 */
export function usePlace(path: string) {
  const active = useTabs((s) => s.active);
  const its = useTabs((s) => hereOf(s).path);
  const [place, setPlace] = useState({ tab: active, path });
  if (path !== place.path || (active !== place.tab && its === path)) setPlace({ tab: active, path });
  return `${place.tab}|${place.path}`;
}

const kept = new Map<string, number>();
export const scrollAt = (place: string) => kept.get(place) ?? 0;

const remembers = (place: string) => !/\|\/(track\/|editor)/.test(place);
/** Long enough for a list that still has to load or measure itself. */
const TRY_MS = 1500;

const area = () => document.getElementById('main-area');
const isList = (el: HTMLElement, page: HTMLElement) => el.scrollHeight > el.clientHeight + 1 && el.clientHeight > page.clientHeight * 0.45 && /auto|scroll/.test(getComputedStyle(el).overflowY);
const listIn = (page: HTMLElement) => [...page.querySelectorAll<HTMLElement>('div')].find((el) => isList(el, page));

export function useKeptScroll(place: string) {
  useLayoutEffect(() => {
    if (!remembers(place)) return;
    const page = area();
    if (!page) return;
    let frame = 0;
    const until = performance.now() + TRY_MS;
    const to = scrollAt(place);
    let ready = false;
    const restore = () => {
      const el = listIn(page);
      if (el && el.scrollHeight - el.clientHeight >= to - 1) {
        el.scrollTop = to;
        ready = true;
      } else if (to && performance.now() < until) frame = requestAnimationFrame(restore);
      else ready = true;
    };
    restore();
    const onScroll = (e: Event) => {
      const el = e.target as HTMLElement;
      if (ready && el instanceof HTMLElement && page.contains(el) && el.clientHeight > page.clientHeight * 0.45) kept.set(place, el.scrollTop);
    };
    // Scrolling yourself comes first.
    const mine = () => {
      cancelAnimationFrame(frame);
      ready = true;
    };
    page.addEventListener('scroll', onScroll, true);
    page.addEventListener('wheel', mine, { capture: true, passive: true });
    page.addEventListener('pointerdown', mine, true);
    return () => {
      cancelAnimationFrame(frame);
      page.removeEventListener('scroll', onScroll, true);
      page.removeEventListener('wheel', mine, true);
      page.removeEventListener('pointerdown', mine, true);
    };
  }, [place]);
}
