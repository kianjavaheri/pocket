// Folding a folder in the list: its things slide out from under it while what's below makes room, and
// back again. The rows are placed one by one (only those on screen exist), so this moves them one by one.
import { type RefObject, useLayoutEffect, useRef } from 'react';

import { ROW } from './css';

interface Item {
  path: string;
  depth: number;
}
export interface Slide<R extends Item> {
  folder: string;
  opening: boolean;
  /** Where the first of its things is (or was) in the list. */
  from: number;
  kids: R[];
}

/** What to slide between two lists: only when all that changed is one folder. */
export function slideOf<R extends Item>(before: { rows: R[]; open: Set<string> }, after: { rows: R[]; open: Set<string> }): Slide<R> | null {
  const opening = after.open.size > before.open.size;
  const [more, less] = opening ? [after, before] : [before, after];
  const changed = [...more.open].filter((p) => !less.open.has(p));
  if (changed.length !== 1 || more.open.size - less.open.size !== 1) return null;
  const at = more.rows.findIndex((r) => r.path === changed[0]);
  if (at < 0) return null;
  let end = at + 1;
  while (end < more.rows.length && more.rows[end]!.depth > more.rows[at]!.depth) end++;
  const kids = more.rows.slice(at + 1, end);
  if (!kids.length || more.rows.length - less.rows.length !== kids.length) return null;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  return { folder: changed[0]!, opening, from: at + 1, kids };
}

/** How far out the last one was, to go on from there when it's turned around halfway. */
interface Last {
  now: { folder: string; out: number } | null;
}

/** Returns what stops it and puts every row where it belongs. */
function play<R extends Item>(slide: Slide<R>, rows: R[], el: HTMLElement, last: Last, onEnd: () => void): () => void {
  const spacer = el.querySelector<HTMLElement>('.fs-room')!;
  const { from, kids, opening } = slide;
  const kidAt = new Map(kids.map((r, i) => [r.path, i]));
  const rowAt = new Map(rows.map((r, i) => [r.path, i]));
  // Of a big folder, only as much as fits on the screen.
  const fits = Math.max(1, Math.ceil((el.scrollTop + el.clientHeight) / ROW) - from);
  const all = Math.min(kids.length, fits) * ROW;
  const each = (put: (row: HTMLElement, path: string) => void) => el.querySelectorAll<HTMLElement>('[data-path]').forEach((row) => put(row, row.dataset.path!));
  const place = (out: number) => {
    last.now = { folder: slide.folder, out };
    spacer.style.height = `${out}px`;
    each((row, path) => {
      const kid = kidAt.get(path);
      const i = rowAt.get(path) ?? 0;
      if (kid !== undefined) {
        const under = all - out;
        row.style.transform = `translateY(${-under}px)`;
        row.style.clipPath = `inset(${Math.min(ROW, Math.max(0, under - kid * ROW))}px 0 0)`;
        row.style.visibility = kid * ROW < all ? '' : 'hidden';
      } else if (i >= from) row.style.transform = `translateY(${out - (opening ? kids.length * ROW : 0)}px)`;
    });
  };
  const start = last.now?.folder === slide.folder ? Math.min(all, last.now.out) : opening ? 0 : all;
  const end = opening ? all : 0;
  const ms = 220 + Math.min(120, all / 3);
  let began: number | null = null;
  let next = 0;
  const step = (now: number) => {
    began ??= now;
    const t = Math.min(1, (now - began) / ms);
    place(start + (end - start) * (1 - (1 - t) ** 4));
    if (t < 1) return void (next = requestAnimationFrame(step));
    last.now = null;
    onEnd();
  };
  place(start);
  next = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(next);
    spacer.style.height = '';
    each((row) => {
      row.style.transform = row.style.clipPath = row.style.visibility = '';
    });
  };
}

/** The list has an empty `.fs-room` under its height, as tall as what's out at the moment. */
export function useSlide<R extends Item>(slide: Slide<R> | null, rows: R[], list: RefObject<HTMLElement | null>, onEnd: () => void) {
  const last = useRef<Last>({ now: null });
  const ended = useRef(onEnd);
  useLayoutEffect(() => {
    ended.current = onEnd;
  });
  useLayoutEffect(() => {
    if (slide && list.current) return play(slide, rows, list.current, last.current, () => ended.current());
    last.current.now = null;
  }, [slide, rows, list]);
}
