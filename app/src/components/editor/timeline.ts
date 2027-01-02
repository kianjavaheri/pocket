// The track: draws it on a canvas and handles the mouse on it. FL Studio's playlist is the model:
// clips with a title bar, slice / slip / mute tools, right-click deletes, Shift-drag copies, Ctrl-wheel zooms.
import { barStart, gridOf } from '@shared/bars';
import * as E from '@shared/edit';
import { speedText } from '@shared/speed';
import { ArrowDown, ArrowLeftToLine, ArrowRightToLine, ArrowUp, Copy, RotateCcw, Scissors, SlidersHorizontal, Trash2, Volume2, VolumeX, ZoomIn } from 'lucide-react-native';
import { createElement } from 'react';

import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { channelsOf, type Source, sourceOf } from './sources';
import { barLines, gridOfEdit } from './barClock';
import { clock } from './look';
import { before, change, cutFrame, during, duplicate, endDrag, remove, setClips, shiftLayer, sliceAt, toggleMute, type Tool, total, useEditor } from './store';
import { position, seek, setHead } from './transport';

const menuIcon = (icon: typeof Copy, color: string = colors.text) => createElement(icon, { size: 20, color, strokeWidth: 1.6 });

const RULER = 24;
/** Between two layers, and how far down a clip is dragged before the next layer opens under it. */
const GAP = 5;
const DOWN = 34;
const MAP = 30;
const PAD = 12;
/** Pixels a second: as far in as single samples. */
const MAX_ZOOM = 24_000;
/** Pixels from which things pull. */
const PULL = 8;
const EDGE = 7;

type Zone =
  | { on: 'ruler' | 'empty' | 'map' }
  | { on: 'clip' | 'menu' | 'number' | 'in' | 'out' | 'fadeIn' | 'fadeOut'; clip: E.Clip };
type Drag =
  | { kind: 'head' }
  | { kind: 'map'; grab: number }
  | { kind: 'pan'; x: number; scroll: number }
  | { kind: 'erase' }
  | { kind: 'mute'; on: boolean }
  | { kind: 'box'; x: number; y: number; t: number; keep: string[] }
  | { kind: 'move'; ids: string[]; id: string; t: number; x: number; y: number; live: boolean; open: boolean; copy: boolean; only: boolean }
  | { kind: 'edge'; id: string; edge: 'in' | 'out'; off: number; x: number }
  | { kind: 'slip'; id: string; t: number }
  | { kind: 'fade'; id: string; side: 'fadeIn' | 'fadeOut' };

/** Where a clip is drawn: on its way to where it is. */
type Shown = { at: number; lane: number; alpha: number; seen: boolean };

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

export class Timeline {
  /** Pixels per second, and the second at the left edge. */
  private zoom = 0;
  private scroll = 0;
  private toZoom = 0;
  private toScroll = 0;
  /** This moment stays under this pixel while zooming. */
  private anchor: { t: number; x: number } | null = null;
  /** Shows everything, also as things get longer, until you zoom or scroll. */
  private fitted = true;
  private follow = true;
  private files = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private shown = new Map<string, Shown>();
  private leaving: { clip: E.Clip; at: number; alpha: number }[] = [];
  /** How many layers there's room for: on its way to how many there are. */
  private rows = 1;
  private last: E.Clip[] = [];
  private mouse: { x: number; y: number; alt: boolean } | null = null;
  private drag: Drag | null = null;
  private frame = 0;
  private then = 0;
  private stale = true;
  private g: CanvasRenderingContext2D;
  private off: (() => void)[] = [];

  constructor(
    private el: HTMLCanvasElement,
    private onNumber: (clip: E.Clip, x: number, y: number) => void,
  ) {
    this.g = el.getContext('2d')!;
    const on = <K extends keyof HTMLElementEventMap>(name: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      el.addEventListener(name, fn, o);
      this.off.push(() => el.removeEventListener(name, fn, o));
    };
    on('pointerdown', this.down);
    on('pointermove', this.move);
    on('pointerup', this.up);
    on('pointercancel', this.cancel);
    on('pointerleave', () => {
      if (!this.drag) this.mouse = null;
      this.touch();
    });
    on('contextmenu', (e) => e.preventDefault());
    // The box a click opens (a clip's number) keeps the cursor.
    on('mousedown', (e) => e.preventDefault());
    on('dblclick', this.double);
    on('wheel', this.wheel, { passive: false });
    const size = new ResizeObserver(() => this.measure());
    size.observe(el.parentElement!);
    this.off.push(() => size.disconnect(), useEditor.subscribe(() => this.touch()));
    const key = (e: KeyboardEvent) => {
      if (this.mouse && this.mouse.alt !== e.altKey) {
        this.mouse.alt = e.altKey;
        this.touch();
      }
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    this.off.push(() => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    });
    void document.fonts?.ready.then(() => this.touch());
    this.measure();
    this.frame = requestAnimationFrame(this.loop);
  }

  destroy() {
    if (this.drag) this.cancel();
    cancelAnimationFrame(this.frame);
    this.off.forEach((f) => f());
  }

  // ---------------------------------------------------------------- view

  private touch = () => {
    this.stale = true;
  };
  private measure() {
    const box = this.el.parentElement!.getBoundingClientRect();
    this.w = Math.max(50, box.width);
    this.h = Math.max(120, box.height);
    this.dpr = window.devicePixelRatio || 1;
    this.el.width = Math.round(this.w * this.dpr);
    this.el.height = Math.round(this.h * this.dpr);
    this.el.style.width = `${this.w}px`;
    this.el.style.height = `${this.h}px`;
    this.touch();
  }
  private x = (t: number) => (t - this.scroll) * this.zoom + PAD;
  private t = (x: number) => (x - PAD) / this.zoom + this.scroll;
  private xy(e: MouseEvent) {
    const box = this.el.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }
  private room = () => this.w - PAD * 2;
  private fitZoom = () => this.room() / Math.max(0.5, total());
  /** A bit further out than everything, for room to pull clips longer. */
  private minZoom = () => Math.min(this.fitZoom() / 4, 40);
  private maxScroll = (zoom = this.zoom) => Math.max(0, total() - (this.room() / zoom) * 0.6);
  /** Where the clips are, all layers together. */
  private get area() {
    return { y: RULER + 8, h: Math.max(60, this.h - RULER - MAP - 24) };
  }
  private layers() {
    const n = E.lanesOf(useEditor.getState().edit);
    const d = this.drag;
    return d?.kind === 'move' && d.open ? Math.min(E.MAX_LANES, Math.max(n, E.lanesOf(this.copied ?? before()) + 1)) : n;
  }
  /** One layer. */
  private row(lane: number, rows = this.rows) {
    const { y, h } = this.area;
    const tall = (h - GAP * (rows - 1)) / rows;
    return { y: y + lane * (tall + GAP), h: Math.max(8, tall) };
  }
  private laneAt(y: number, rows = this.rows) {
    const { y: top, h } = this.area;
    return clamp(Math.floor(((y - top + GAP / 2) / (h + GAP)) * rows), 0, Math.ceil(rows) - 1);
  }
  /** The bar with a clip's name. */
  private get title() {
    return this.row(0).h < 52 ? 15 : 20;
  }

  zoomBy(by: number, x?: number) {
    const head = this.x(position());
    const at = x ?? (head > PAD && head < this.w - PAD ? head : this.w / 2);
    this.toZoom = clamp((this.toZoom || this.zoom) * by, this.minZoom(), MAX_ZOOM);
    this.anchor = { t: this.t(at), x: at };
    this.fitted = Math.abs(this.toZoom / this.fitZoom() - 1) < 0.03;
    this.touch();
  }
  fit() {
    this.fitted = true;
    this.anchor = null;
    this.touch();
  }
  /** Zooms to the selected clips. */
  zoomToSelection() {
    const { edit, sel } = useEditor.getState();
    const mine = edit.clips.filter((c) => sel.includes(c.id));
    if (!mine.length) return this.fit();
    const a = Math.min(...mine.map((c) => c.at));
    const b = Math.max(...mine.map((c) => E.endOf(c, sourceOf)));
    this.fitted = false;
    this.anchor = null;
    this.toZoom = clamp((this.room() * 0.9) / (b - a), this.minZoom(), MAX_ZOOM);
    this.toScroll = Math.max(0, a - (this.room() * 0.05) / this.toZoom);
  }

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const { x } = this.xy(e);
    if (e.ctrlKey || e.metaKey) return this.zoomBy(Math.exp(-clamp(e.deltaY, -60, 60) * (e.ctrlKey && Math.abs(e.deltaY) < 20 ? 0.012 : 0.006)), x);
    const px = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 16 : 1);
    if (this.fitted) return;
    this.fitted = false;
    this.follow = false;
    this.anchor = null;
    this.toZoom = this.zoom;
    // The wheel's own steps are smooth already on a trackpad.
    this.toScroll = clamp(this.toScroll + px / this.zoom, 0, this.maxScroll());
    if (e.deltaMode === 0 && Math.abs(px) < 40) this.scroll = this.toScroll;
    this.touch();
  };

  // ---------------------------------------------------------------- every frame

  private loop = (now: number) => {
    this.frame = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.then) / 1000);
    this.then = now;
    const s = useEditor.getState();
    if ((window.devicePixelRatio || 1) !== this.dpr) this.measure();
    if (!this.zoom) {
      this.zoom = this.toZoom = this.fitZoom();
      this.stale = true;
    }
    const moving = this.settle(dt, s.edit.clips);
    if (moving || this.stale || s.playing || this.drag) {
      this.stale = false;
      this.draw(s);
    }
  };

  private settle(dt: number, clips: E.Clip[]): boolean {
    let moving = false;
    const ease = (from: number, to: number, speed: number, close: number) => {
      if (Math.abs(to - from) < close) return to;
      moving = true;
      return from + (to - from) * (1 - Math.exp(-dt * speed));
    };
    this.rows = ease(this.rows, this.layers(), 24, 0.004);
    const files = useEditor.getState().edit.sources.length;
    // Something new came in: shows it.
    if (files > this.files) this.fit();
    this.files = files;
    if (this.drag?.kind === 'edge' && this.pullOut(dt)) moving = true;
    if (this.fitted && !this.drag) {
      this.toZoom = this.fitZoom();
      this.toScroll = 0;
    }
    const z = this.zoom;
    this.zoom = ease(z, this.toZoom, 20, this.toZoom * 0.0005);
    if (this.anchor) {
      // Never past the beginning or the end, not even on the way: it would have to slide back afterwards.
      this.scroll = this.toScroll = clamp(this.anchor.t - (this.anchor.x - PAD) / this.zoom, 0, this.maxScroll());
      if (this.zoom === this.toZoom) this.anchor = null;
    } else if (this.drag?.kind !== 'edge') {
      const { playing } = useEditor.getState();
      if (playing && this.follow && !this.drag && !this.fitted) {
        const p = position();
        const wide = this.room() / this.zoom;
        // A page at a time, like turning one.
        if (p > this.toScroll + wide * 0.95 || p < this.toScroll) this.toScroll = clamp(p - wide * 0.05, 0, this.maxScroll());
      }
      if (!this.drag && this.toScroll > this.maxScroll(this.toZoom) && !playing) this.toScroll = this.maxScroll(this.toZoom);
      // Zooming to somewhere (everything, the selected clips): one movement around the moment that both views
      // have in the same place, so nothing swings by on the way.
      if (this.zoom !== z && Math.abs(z / this.toZoom - 1) > 0.002) {
        const still = (this.scroll * z - this.toScroll * this.toZoom) / (z - this.toZoom);
        this.scroll = still - ((still - this.scroll) * z) / this.zoom;
      } else this.scroll = ease(this.scroll, this.toScroll, 18, 0.2 / this.zoom);
    }

    // Clips glide to their place; new ones fade in, deleted ones fade out.
    const held = this.drag?.kind === 'move' && this.drag.live ? this.drag.ids : null;
    const now = new Set<string>();
    for (const c of clips) {
      now.add(c.id);
      let v = this.shown.get(c.id);
      if (!v) this.shown.set(c.id, (v = { at: c.at, lane: E.laneOf(c), alpha: this.last.some((p) => p.src === c.src && p.in <= c.in && p.out >= c.out && Math.abs(p.at + (c.in - p.in) / E.rateOf(c, sourceOf) - c.at) < 0.001) ? 1 : 0, seen: true }));
      v.lane = ease(v.lane, E.laneOf(c), 24, 0.005);
      if (held?.includes(c.id)) continue;
      v.at = this.drag?.kind === 'edge' ? c.at : ease(v.at, c.at, 22, 0.3 / this.zoom);
      v.alpha = ease(v.alpha, 1, 16, 0.02);
    }
    if (this.last !== clips) {
      for (const c of this.last) {
        const v = this.shown.get(c.id);
        if (!now.has(c.id) && v) {
          this.shown.delete(c.id);
          this.leaving.push({ clip: c, at: v.at, alpha: 1 });
        }
      }
      this.last = clips;
    }
    this.leaving = this.leaving.filter((l) => {
      l.alpha = ease(l.alpha, 0, 18, 0.03);
      return l.alpha > 0;
    });
    return moving;
  }

  // ---------------------------------------------------------------- mouse

  private spot(x: number, y: number): Zone {
    if (y < RULER) return { on: 'ruler' };
    if (y > this.h - MAP - 6) return { on: 'map' };
    const lane = this.laneAt(y);
    const { y: top, h } = this.row(lane);
    const TITLE = this.title;
    if (y < top || y > top + h) return { on: 'empty' };
    const { edit, sel, tool } = useEditor.getState();
    let near: Zone | null = null;
    for (const c of edit.clips) {
      if (E.laneOf(c) !== lane) continue;
      const a = this.x(c.at);
      const b = this.x(E.endOf(c, sourceOf));
      if (x < a - 4 || x > b + 4) continue;
      const w = b - a;
      const edge = Math.min(EDGE, w / 4);
      const fades = (tool === 'move' || tool === 'select') && w > 40 && y > top + TITLE - 2 && y < top + TITLE + 14 && (sel.includes(c.id) || (this.mouse && this.mouse.x >= a && this.mouse.x <= b));
      if (fades && x >= a && x <= b) {
        const long = E.lengthOf(c, sourceOf);
        if (Math.abs(x - (a + clamp(c.fadeIn, 0, long) * this.zoom + 9)) < 8 && !(c.fadeIn === 0 && x < a + 3)) return { on: 'fadeIn', clip: c };
        if (Math.abs(x - (b - clamp(c.fadeOut, 0, long) * this.zoom - 9)) < 8 && !(c.fadeOut === 0 && x > b - 3)) return { on: 'fadeOut', clip: c };
      }
      if (tool === 'move' || tool === 'select') {
        if (x < a + edge) {
          near ??= { on: 'in', clip: c };
          if (x >= a) return near;
          continue;
        }
        if (x > b - edge) {
          near = { on: 'out', clip: c };
          if (x <= b) return near;
          continue;
        }
      }
      if (x < a || x > b) continue;
      if (y < top + TITLE && w > 56) {
        if (x < a + 20) return { on: 'menu', clip: c };
        if (TITLE > 15 && x < a + 44) return { on: 'number', clip: c };
      }
      return { on: 'clip', clip: c };
    }
    return near ?? { on: 'empty' };
  }

  private down = (e: PointerEvent) => {
    const { x, y } = this.xy(e);
    this.mouse = { x, y, alt: e.altKey };
    (document.activeElement as HTMLElement | null)?.blur?.();
    const at = this.spot(x, y);
    const { sel, tool, edit } = useEditor.getState();
    const t = this.t(x);
    const start = (d: Drag) => {
      this.drag = d;
      this.el.setPointerCapture(e.pointerId);
      this.follow = true;
      this.touch();
    };
    if (e.button === 1) {
      e.preventDefault();
      this.fitted = false;
      return start({ kind: 'pan', x, scroll: this.scroll });
    }
    if (e.button === 2) {
      if (at.on === 'ruler' || at.on === 'map') return;
      start({ kind: 'erase' });
      if ('clip' in at) {
        during(edit);
        during(E.removeClips(edit, [at.clip.id], sourceOf));
      }
      return;
    }
    if (e.button !== 0) return;
    if (at.on === 'ruler') {
      setHead(t);
      return start({ kind: 'head' });
    }
    if (at.on === 'map') {
      const { a, b } = this.window();
      const inside = x >= a && x <= b;
      this.fitted = false;
      this.toZoom = this.zoom;
      start({ kind: 'map', grab: inside ? x - a : (b - a) / 2 });
      return this.dragMap(x);
    }
    const mod = e.ctrlKey || e.metaKey;
    if (at.on === 'empty' || tool === 'select' || mod) {
      if (mod && 'clip' in at) {
        const { id } = at.clip;
        useEditor.setState({ sel: sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id] });
      } else if (tool === 'select' && 'clip' in at && !e.shiftKey) useEditor.setState({ sel: [at.clip.id] });
      else if (!e.shiftKey && !mod) useEditor.setState({ sel: [] });
      return start({ kind: 'box', x, y, t, keep: useEditor.getState().sel });
    }
    if (!('clip' in at)) return;
    const c = at.clip;
    if (at.on === 'menu') {
      if (!sel.includes(c.id)) useEditor.setState({ sel: [c.id] });
      return this.menu(c);
    }
    if (at.on === 'number') {
      useEditor.setState({ sel: [c.id] });
      return this.onNumber(c, this.x(c.at) + 22, this.row(E.laneOf(c)).y);
    }
    if (tool === 'slice') return this.sliceHere(c);
    if (tool === 'mute') {
      const on = !c.muted;
      during(E.patchClips(edit, [c.id], { muted: on || undefined }));
      return start({ kind: 'mute', on });
    }
    if (tool === 'slip') {
      useEditor.setState({ sel: [c.id] });
      during(edit);
      return start({ kind: 'slip', id: c.id, t });
    }
    if (at.on === 'in' || at.on === 'out') {
      useEditor.setState({ sel: [c.id] });
      during(edit);
      // The view stays as it is, also afterwards: the end you just cut off can be pulled back out.
      this.fitted = false;
      this.toZoom = this.zoom;
      this.anchor = null;
      return start({ kind: 'edge', id: c.id, edge: at.on, off: t - (at.on === 'in' ? c.at : E.endOf(c, sourceOf)), x });
    }
    if (at.on === 'fadeIn' || at.on === 'fadeOut') {
      useEditor.setState({ sel: [c.id] });
      during(edit);
      return start({ kind: 'fade', id: c.id, side: at.on });
    }
    const mine = sel.includes(c.id);
    const ids = mine ? sel : [c.id];
    if (!mine) useEditor.setState({ sel: ids });
    start({ kind: 'move', ids, id: c.id, t, x, y, live: false, open: false, copy: e.shiftKey, only: mine });
  };

  private sliceHere(c: E.Clip) {
    const f = cutFrame(c, this.t(this.mouse!.x), this.mouse!.alt ? 0 : PULL / this.zoom, position());
    const { edit, sel } = useEditor.getState();
    const { edit: next, made } = E.sliceClip(edit, c.id, f, sourceOf);
    if (made) change(next, sel.includes(c.id) ? [...sel, made] : sel);
  }

  private move = (e: PointerEvent) => {
    const { x, y } = this.xy(e);
    this.mouse = { x, y, alt: e.altKey };
    this.touch();
    const d = this.drag;
    if (!d) {
      const at = this.spot(x, y);
      const { tool } = useEditor.getState();
      const byTool: Record<Tool, string> = { move: 'grab', slice: 'crosshair', slip: 'ew-resize', mute: 'pointer', select: 'default' };
      this.el.style.cursor =
        at.on === 'in' || at.on === 'out' || at.on === 'fadeIn' || at.on === 'fadeOut' ? 'ew-resize' : at.on === 'menu' || at.on === 'number' ? 'pointer' : at.on === 'ruler' ? 'text' : at.on === 'clip' ? byTool[tool] : 'default';
      return;
    }
    this.drags(d, x, y, e);
  };

  private drags(d: Drag, x: number, y: number, e: { altKey: boolean }) {
    const t = this.t(x);
    const reach = e.altKey ? 0 : PULL / this.zoom;
    const base = before();
    switch (d.kind) {
      case 'head':
        return setHead(t);
      case 'pan':
        this.scroll = this.toScroll = clamp(d.scroll - (x - d.x) / this.zoom, 0, this.maxScroll());
        return;
      case 'map':
        return this.dragMap(x);
      case 'erase':
      case 'mute': {
        const at = this.spot(x, y);
        if (!('clip' in at)) return;
        const { edit } = useEditor.getState();
        if (d.kind === 'erase') during(E.removeClips(edit, [at.clip.id], sourceOf));
        else if (!!at.clip.muted !== d.on) during(E.patchClips(edit, [at.clip.id], { muted: d.on || undefined }));
        return;
      }
      case 'box': {
        if (Math.abs(x - d.x) < 3) return;
        const [a, b] = [Math.min(d.t, t), Math.max(d.t, t)];
        const [top, end] = this.boxed(d.y, y);
        const hit = useEditor.getState().edit.clips.filter((c) => E.laneOf(c) >= top && E.laneOf(c) <= end && c.at < b && E.endOf(c, sourceOf) > a).map((c) => c.id);
        useEditor.setState({ sel: [...new Set([...d.keep, ...hit])] });
        return;
      }
      case 'edge': {
        const c = base.clips.find((k) => k.id === d.id);
        if (!c) return;
        const now = useEditor.getState().edit.clips.find((k) => k.id === d.id)!;
        const s = sourceOf(c.src);
        // Pulled left, the clip's other end stays where it is on the screen.
        const f = cutFrame(now, t - d.off, reach, position());
        const next = E.trimClip(base, d.id, d.edge, f, sourceOf);
        const mine = next.clips.find((k) => k.id === d.id)!;
        during(next);
        if (next.joined && !c.lane && d.edge === 'in') this.scroll = this.toScroll = this.scroll - (mine.in - now.in) / E.rateOf(c, sourceOf);
        this.edgeOut(x);
        useEditor.setState({ peek: { src: c.src, time: Math.max(0, d.edge === 'in' ? mine.in : mine.out - 1) / s.rate } });
        return;
      }
      case 'slip': {
        const c = base.clips.find((k) => k.id === d.id);
        if (!c) return;
        const { rate } = sourceOf(c.src);
        const next = E.slipClip(base, d.id, (d.t - t) * E.rateOf(c, sourceOf), sourceOf);
        during(next);
        useEditor.setState({ peek: { src: c.src, time: next.clips.find((k) => k.id === d.id)!.in / rate } });
        return;
      }
      case 'fade': {
        const c = base.clips.find((k) => k.id === d.id);
        if (!c) return;
        const long = E.lengthOf(c, sourceOf);
        const raw = (d.side === 'fadeIn' ? t - 9 / this.zoom - c.at : c.at + long - t - 9 / this.zoom) || 0;
        const most = long - (d.side === 'fadeIn' ? c.fadeOut : c.fadeIn);
        return during(E.patchClips(base, [d.id], { [d.side]: raw * this.zoom < 4 ? 0 : clamp(raw, 0, most) }));
      }
      case 'move':
        return this.dragClips(d, x, y, t, reach);
    }
  }
  /** The layers a box from here to there touches. */
  private boxed(from: number, to: number) {
    return [this.laneAt(Math.min(from, to)), this.laneAt(Math.max(from, to))] as const;
  }

  private dragClips(d: Drag & { kind: 'move' }, x: number, y: number, t: number, reach: number) {
    // Sideways it stays on its layer, however tall that is.
    if (Math.abs(y - d.y) > DOWN) d.open = true;
    if (!d.live) {
      if (Math.abs(x - d.x) < 4 && !d.open) return;
      const { edit } = useEditor.getState();
      during(edit);
      if (d.copy) {
        // The copies go along with the mouse; the originals stay.
        const made = E.cloneClips(edit, d.ids, sourceOf);
        if (!made.ids.length) return;
        const from = edit.clips.filter((c) => d.ids.includes(c.id));
        made.ids.forEach((id, i) => this.shown.set(id, { at: from[i]!.at, lane: E.laneOf(from[i]!), alpha: 1, seen: true }));
        d.id = made.ids[Math.max(0, d.ids.indexOf(d.id))]!;
        d.ids = made.ids;
        this.copied = made.edit;
        // Dragged from where the original is, not from where the copy was put.
        this.copyOff = from[0]!.at - made.edit.clips.find((c) => c.id === made.ids[0])!.at;
        during(made.edit, made.ids);
      }
      d.live = true;
    }
    const base = this.copied ?? before();
    const off = this.copied ? this.copyOff : 0;
    const mine = base.clips.filter((c) => d.ids.includes(c.id));
    if (!mine.length) return;
    const down = d.open ? this.laneAt(y, this.layers()) - E.laneOf(base.clips.find((c) => c.id === d.id)!) : 0;
    // On a first layer without gaps they have an order, not a spot.
    const inOrder = base.joined && mine.some((c) => E.laneOf(c) + down <= 0);
    const first = Math.min(...mine.map((c) => c.at));
    let by = t - d.t + off;
    if (!inOrder && reach && useEditor.getState().snap) {
      let best = reach;
      const a = first + by;
      const b = Math.max(...mine.map((c) => E.endOf(c, sourceOf))) + by;
      const rest = base.clips.filter((c) => !d.ids.includes(c.id));
      const spots = [0, position(), ...rest.flatMap((c) => [c.at, E.endOf(c, sourceOf)])];
      // Straight down is where it was, and the bars of what it lies on count too.
      if (d.open) {
        spots.push(first + off);
        for (const c of rest) {
          if (a < c.at || a > E.endOf(c, sourceOf)) continue;
          const s = sourceOf(c.src);
          const speed = E.speedOf(c);
          const line = E.linesNear(s, (a - c.at) * speed + c.in / s.rate, reach * speed);
          if (line !== null) spots.push(c.at + (line - c.in / s.rate) / speed);
        }
      }
      let pull = 0;
      for (const s of spots) for (const edge of [a, b]) if (Math.abs(s - edge) < best) [best, pull] = [Math.abs(s - edge), s - edge];
      by += pull;
    }
    by = Math.max(by, -first);
    during(E.moveClips(base, d.ids, by, sourceOf, down), d.ids);
    for (const c of mine) {
      const v = this.shown.get(c.id);
      if (v) v.at = c.at + (inOrder ? t - d.t + off : by);
    }
    this.edgeOut(x);
  }
  private copied: E.Edit | null = null;
  private copyOff = 0;

  /** An edge held at the side of the view keeps going, faster the further out the mouse is. */
  private pullOut(dt: number): boolean {
    const d = this.drag;
    if (d?.kind !== 'edge' || !this.mouse) return false;
    const { x, y, alt } = this.mouse;
    // Only the way that shows more of the file, and only once it's really being pulled that way.
    const out = d.edge === 'out' ? x - Math.max(this.w - 36, d.x + 6) : x - Math.min(36, d.x - 6);
    if (d.edge === 'out' ? out <= 0 : out >= 0) return false;
    const c = useEditor.getState().edit.clips.find((k) => k.id === d.id);
    if (!c || (d.edge === 'out' ? c.out >= sourceOf(c.src).frames : c.in <= 0)) return false;
    // The view often ends where the window does, so a few pixels have to be enough for a good pace.
    this.scroll += ((clamp(out / 4, -1, 1) * 300 + clamp(out * 20, -1600, 1600)) * dt) / this.zoom;
    this.toScroll = this.scroll;
    this.drags(d, x, y, { altKey: alt });
    return true;
  }
  /** Dragging near the edge of the view brings the rest in. */
  private edgeOut(x: number) {
    if (this.fitted || this.drag?.kind === 'edge') return;
    const by = x > this.w - 30 ? x - this.w + 30 : x < 30 ? x - 30 : 0;
    if (by) this.scroll = this.toScroll = clamp(this.scroll + (by * 0.4) / this.zoom, 0, this.maxScroll());
  }

  private up = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.copied = null;
    if (d.kind === 'head') seek(this.t(this.xy(e).x));
    if (d.kind === 'move' && !d.live && d.only) useEditor.setState({ sel: [d.id] });
    if (d.kind === 'edge') this.toScroll = clamp(this.scroll, 0, this.maxScroll());
    useEditor.setState({ peek: null });
    endDrag();
    this.touch();
  };
  private cancel = () => {
    this.drag = null;
    this.copied = null;
    this.toScroll = clamp(this.scroll, 0, this.maxScroll());
    useEditor.setState({ peek: null });
    endDrag(false);
    this.touch();
  };
  /** Escape: puts back what's being dragged. */
  escape(): boolean {
    if (!this.drag) return false;
    this.cancel();
    return true;
  }
  private double = (e: MouseEvent) => {
    const { x, y } = this.xy(e);
    const at = this.spot(x, y);
    if (at.on === 'map') this.fit();
    else if (at.on === 'clip' && useEditor.getState().tool === 'move') {
      useEditor.setState({ sel: [at.clip.id] });
      this.zoomToSelection();
    } else if (at.on === 'empty') seek(this.t(x));
  };

  private menu(c: E.Clip) {
    const { sel, edit } = useEditor.getState();
    const ids = sel.includes(c.id) ? sel : [c.id];
    const many = ids.length > 1;
    const head = position();
    const inside = head > c.at + E.MIN_CLIP && head < E.endOf(c, sourceOf) - E.MIN_CLIP;
    const s = sourceOf(c.src);
    ui.actions({
      title: many ? `${ids.length} clips` : (c.name ?? s.name),
      actions: [
        ...(inside && !many
          ? [
              { label: 'Slice at the playhead', icon: menuIcon(Scissors), onPress: () => sliceAt(head, c.id) },
              { label: 'Start at the playhead', icon: menuIcon(ArrowRightToLine), onPress: () => change(E.trimClip(edit, c.id, 'in', cutFrame(c, head, 0.005), sourceOf)) },
              { label: 'End at the playhead', icon: menuIcon(ArrowLeftToLine), onPress: () => change(E.trimClip(edit, c.id, 'out', cutFrame(c, head, 0.005), sourceOf)) },
            ]
          : []),
        { label: many ? 'Duplicate them' : 'Duplicate', icon: menuIcon(Copy), separatorBefore: inside && !many, onPress: () => duplicate(ids) },
        ...(E.laneOf(c) ? [{ label: 'To the layer above', icon: menuIcon(ArrowUp), onPress: () => shiftLayer(-1, ids) }] : []),
        { label: E.lanesOf(edit) > 1 ? 'To the layer below' : 'Play over the others, on a new layer', icon: menuIcon(ArrowDown), onPress: () => shiftLayer(1, ids) },
        { label: c.muted ? 'Unmute' : 'Mute', icon: menuIcon(c.muted ? Volume2 : VolumeX), onPress: () => toggleMute(ids) },
        ...(many || (c.in === 0 && c.out === s.frames) ? [] : [{ label: 'Back to the whole file', icon: menuIcon(RotateCcw), onPress: () => change(E.trimClip(E.trimClip(edit, c.id, 'in', 0, sourceOf), c.id, 'out', s.frames, sourceOf)) }]),
        ...(c.fadeIn || c.fadeOut || c.gain !== 1 ? [{ label: 'Reset volume and fades', icon: menuIcon(SlidersHorizontal), onPress: () => setClips(ids, { gain: 1, fadeIn: 0, fadeOut: 0 }) }] : []),
        { label: 'Zoom to it', icon: menuIcon(ZoomIn), onPress: () => this.zoomToSelection() },
        { label: 'Delete', icon: menuIcon(Trash2, colors.danger), destructive: true, separatorBefore: true, onPress: () => remove(ids) },
      ],
    });
  }

  // ---------------------------------------------------------------- the small map at the bottom

  private mapScale = () => this.room() / Math.max(0.5, total());
  private window() {
    const k = this.mapScale();
    const a = PAD + clamp(this.scroll, 0, total()) * k;
    const b = Math.min(this.w - PAD, PAD + (this.scroll + this.room() / this.zoom) * k);
    return { a, b: Math.max(a + 12, b) };
  }
  private dragMap(x: number) {
    if (this.drag?.kind !== 'map') return;
    this.follow = false;
    this.scroll = this.toScroll = clamp((x - this.drag.grab - PAD) / this.mapScale(), 0, this.maxScroll());
  }

  // ---------------------------------------------------------------- drawing

  private draw(s: ReturnType<typeof useEditor.getState>) {
    const { g, w, h } = this;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const { y, h: tall } = this.area;
    const end = total();
    this.ruler(end, s.bars ? gridOfEdit(s.edit) : null);

    g.fillStyle = '#121215';
    const rows = Math.max(1, Math.ceil(this.rows - 0.01));
    if (rows === 1) g.fillRect(0, y - 4, w, tall + 8);
    else
      for (let l = 0; l < rows; l++) {
        const box = this.row(l);
        g.fillRect(0, box.y, w, Math.min(box.h, y + tall - box.y));
      }
    const held = this.drag?.kind === 'move' && this.drag.live ? this.drag.ids : [];
    for (const l of this.leaving) this.clip(l.clip, l.at, E.laneOf(l.clip), l.alpha, 0, false, false);
    const over = this.mouse && !this.drag && this.mouse.y > y ? this.spot(this.mouse.x, this.mouse.y) : null;
    this.hidden(s, over);
    // What's being dragged is on top.
    const count = new Map<number, number>();
    const order = s.edit.clips
      .map((c) => {
        const n = (count.get(E.laneOf(c)) ?? 0) + 1;
        count.set(E.laneOf(c), n);
        return [n, c] as const;
      })
      .sort((a, b) => Number(held.includes(a[1].id)) - Number(held.includes(b[1].id)));
    for (const [n, c] of order) {
      const v = this.shown.get(c.id);
      if (v) this.clip(c, v.at, v.lane, v.alpha, n, s.sel.includes(c.id), (over && 'clip' in over && over.clip.id === c.id) || held.includes(c.id), held.includes(c.id));
    }

    if (this.drag?.kind === 'box' && this.mouse && Math.abs(this.mouse.x - this.drag.x) > 3) {
      const [a, b] = [Math.min(this.drag.x, this.mouse.x), Math.max(this.drag.x, this.mouse.x)];
      g.fillStyle = 'rgba(242,239,230,0.08)';
      const [first, last] = this.boxed(this.drag.y, this.mouse.y);
      const top = this.row(first).y - 4;
      const high = this.row(last).y + this.row(last).h + 4 - top;
      g.fillRect(a, top, b - a, high);
      g.strokeStyle = 'rgba(242,239,230,0.45)';
      g.lineWidth = 1;
      g.strokeRect(a + 0.5, top + 0.5, b - a, high - 1);
    }
    if (s.tool === 'slice' && over?.on === 'clip' && this.mouse) this.knife(over.clip);
    this.map(s, end);
    this.head(end, y, tall);
  }

  /** The part of the file that was cut off, faintly: what comes back when the edge is pulled out. */
  private hidden(s: ReturnType<typeof useEditor.getState>, over: Zone | null) {
    const { g, w } = this;
    const id = this.drag ? (this.drag.kind === 'edge' ? this.drag.id : null) : over?.on === 'in' || over?.on === 'out' ? over.clip.id : s.sel.length === 1 ? s.sel[0] : null;
    const c = s.edit.clips.find((k) => k.id === id);
    const v = c && this.shown.get(c.id);
    if (!c || !v) return;
    const src = sourceOf(c.src);
    const whole: E.Clip = { ...c, in: 0, out: src.frames, fadeIn: 0, fadeOut: 0 };
    const rate = E.rateOf(c, sourceOf);
    const a = this.x(v.at) - (c.in / rate) * this.zoom;
    const wide = (src.frames / rate) * this.zoom;
    const { y, h } = this.row(v.lane);
    const TITLE = this.title;
    if (a > w || a + wide < 0 || (c.in === 0 && c.out === src.frames)) return;
    g.save();
    g.globalAlpha = 0.28;
    g.beginPath();
    g.roundRect(a, y, wide, h, 5);
    g.clip();
    g.fillStyle = rgba(src.color, 0.12);
    g.fillRect(a, y, wide, h);
    this.wave(whole, src, a, wide, y + TITLE + 4, Math.max(2, h - TITLE - 8), src.color);
    g.restore();
  }

  private ruler(end: number, grid: ReturnType<typeof gridOfEdit>) {
    const { g, w } = this;
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
    const step = steps.find((k) => k * this.zoom >= 72) ?? 3600;
    const places = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    g.fillStyle = '#0D0D0F';
    g.fillRect(0, 0, w, RULER);
    g.font = `10.5px ${fonts.medium}`;
    g.textBaseline = 'middle';
    if (grid) {
      for (const { t, label } of barLines(grid, Math.max(0, this.t(0)), this.t(w), 72 / this.zoom)) {
        if (t < -1e-6) continue;
        const x = Math.round(this.x(t));
        const inside = t <= end + 1e-6;
        g.fillStyle = inside ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)';
        g.fillRect(x, RULER - (label ? 7 : 3), 1, label ? 7 : 3);
        if (!label) continue;
        // The bars stand out from the beats in them.
        g.fillStyle = !inside ? colors.textFaint : label.includes('.') ? colors.textFaint : colors.textDim;
        g.fillText(label, x + 4, RULER / 2 - 1);
      }
      return;
    }
    const first = Math.max(0, Math.floor(this.t(0) / step));
    for (let i = first; ; i++) {
      const x = this.x(i * step);
      if (x > w) break;
      const inside = i * step <= end + 1e-6;
      g.fillStyle = inside ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)';
      g.fillRect(Math.round(x), RULER - 7, 1, 7);
      for (let k = 1; k < 5; k++) g.fillRect(Math.round(x + (k * step * this.zoom) / 5), RULER - 3, 1, 3);
      g.fillStyle = inside ? colors.textDim : colors.textFaint;
      g.fillText(clock(i * step, places), Math.round(x) + 4, RULER / 2 - 1);
    }
  }

  private clip(c: E.Clip, at: number, lane: number, alpha: number, n: number, selected: boolean, hover: boolean, lifted = false) {
    const { g, w } = this;
    const s = sourceOfSafe(c.src);
    if (!s) return;
    const { y: top, h: tall } = this.row(lane);
    const TITLE = this.title;
    const a = this.x(at);
    const long = ((c.out - c.in) / (s.rate * E.speedOf(c))) * this.zoom;
    if (a > w || a + long < 0) return;
    // A thin line between clips that touch.
    const wide = Math.max(2, long - 1);
    const tint = c.muted ? '#77757A' : s.color;
    g.save();
    // New clips grow in a little.
    const grow = 0.94 + 0.06 * alpha;
    if (grow < 1) {
      g.translate(0, top + tall / 2);
      g.scale(1, grow);
      g.translate(0, -(top + tall / 2));
    }
    g.globalAlpha = alpha * (c.muted ? 0.55 : 1);
    if (lifted) {
      g.shadowColor = 'rgba(0,0,0,0.6)';
      g.shadowBlur = 18;
      g.shadowOffsetY = 6;
    }
    const r = Math.min(5, wide / 2);
    const round = () => {
      g.beginPath();
      g.roundRect(a, top, wide, tall, r);
    };
    round();
    g.fillStyle = '#17171A';
    g.fill();
    g.shadowColor = 'transparent';
    g.save();
    round();
    g.clip();
    g.fillStyle = rgba(tint, selected ? 0.24 : hover ? 0.18 : 0.13);
    g.fillRect(a, top, wide, tall);
    const body = { y: top + TITLE, h: tall - TITLE };
    this.bars(c, s, a, wide, body.y, body.h);
    this.wave(c, s, a, wide, body.y + 4, Math.max(2, body.h - 8), tint);
    this.fades(c, s, a, wide, body.y, body.h, tint, (selected || hover) && wide > 40);

    g.fillStyle = tint;
    g.globalAlpha *= selected || hover ? 1 : 0.86;
    g.fillRect(a, top, wide, TITLE);
    g.fillStyle = 'rgba(0,0,0,0.78)';
    const mid = top + TITLE / 2 + 0.5;
    g.textBaseline = 'middle';
    // The name stays readable while the clip's beginning is out of view.
    const from = Math.max(a, 0);
    if (wide > 56) {
      g.beginPath();
      g.moveTo(a + 7, mid - 2.5);
      g.lineTo(a + 15, mid - 2.5);
      g.lineTo(a + 11, mid + 2.5);
      g.fill();
      if (n && TITLE > 15) {
        g.beginPath();
        g.roundRect(a + 21, top + 3.5, 20, TITLE - 7, 4);
        g.fill();
        g.fillStyle = tint;
        g.font = `10.5px ${fonts.bold}`;
        g.textAlign = 'center';
        g.fillText(String(n), a + 31, mid);
        g.textAlign = 'left';
      }
      g.fillStyle = 'rgba(0,0,0,0.82)';
      g.font = `11px ${fonts.semibold}`;
      g.fillText(`${c.muted ? 'Muted · ' : ''}${c.speed ? `${speedText(c.speed)} · ` : ''}${c.name || s.name}`, from > a + 46 ? from + 6 : a + (TITLE > 15 ? 47 : 21), mid);
    } else if (n && wide > 14) {
      g.font = `10px ${fonts.bold}`;
      g.textAlign = 'center';
      g.fillText(String(n), a + wide / 2, mid);
      g.textAlign = 'left';
    }
    g.restore();
    if (selected || hover) {
      g.beginPath();
      g.roundRect(a + 0.75, top + 0.75, Math.max(1, wide - 1.5), tall - 1.5, r);
      g.strokeStyle = selected ? colors.accent : rgba(tint, 0.6);
      g.lineWidth = selected ? 1.5 : 1;
      g.stroke();
    }
    // What to grab to make it shorter or longer.
    const { tool } = useEditor.getState();
    if ((hover || selected) && wide > 30 && (tool === 'move' || tool === 'select')) {
      g.fillStyle = selected ? colors.accent : rgba(tint, 0.9);
      const m = body.y + body.h / 2;
      for (const x of [a + 3, a + wide - 6]) {
        g.beginPath();
        const high = Math.min(26, body.h - 6);
        g.roundRect(x, m - high / 2, 3, high, 1.5);
        g.fill();
      }
    }
    g.restore();
  }

  private bars(c: E.Clip, s: Source, a: number, wide: number, y: number, h: number) {
    const { g, w } = this;
    const grid = gridOf(s.timed);
    // Pixels for a second of the file.
    const zoom = this.zoom / E.speedOf(c);
    const pos = (t: number) => a + (t - c.in / s.rate) * zoom;
    if (grid) {
      const px = grid.bar * zoom;
      let every = 1;
      while (px * every < 22) every *= every === 1 ? 4 : 2;
      const from = (Math.max(0, -a) / zoom + c.in / s.rate - grid.start) / grid.bar;
      for (let b = Math.floor(from / every) * every; ; b += every) {
        const x = pos(barStart(grid, b + 1));
        if (x > Math.min(w, a + wide)) break;
        if (x < a) continue;
        g.fillStyle = b % (every * 4) === 0 ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.06)';
        g.fillRect(Math.round(x), y, 1, h);
        if (b >= 0 && px * every > 34) {
          g.fillStyle = 'rgba(255,255,255,0.32)';
          g.font = `9.5px ${fonts.medium}`;
          g.textBaseline = 'alphabetic';
          g.fillText(String(b + 1), Math.round(x) + 3, y + h - 4);
        }
      }
    }
    g.font = `10px ${fonts.semibold}`;
    g.textBaseline = 'middle';
    let clear = -Infinity;
    for (const m of s.timed?.bars?.markers ?? []) {
      const x = pos(m.atMs / 1000);
      if (x < a - 1 || x > a + wide) continue;
      g.fillStyle = 'rgba(255,255,255,0.3)';
      g.fillRect(Math.round(x), y, 1, h);
      if (!m.name || x < clear) continue;
      g.fillStyle = 'rgba(255,255,255,0.62)';
      g.fillText(m.name, x + 4, y + 10);
      clear = x + g.measureText(m.name).width + 12;
    }
  }

  private wave(c: E.Clip, s: Source, a: number, wide: number, y: number, h: number, tint: string) {
    const { g, w, dpr } = this;
    const mid = y + h / 2;
    const half = h / 2;
    const rate = s.rate * E.speedOf(c);
    const perPx = rate / this.zoom / dpr;
    const from = Math.max(0, Math.floor(Math.max(a, 0) * dpr));
    const to = Math.min(Math.ceil(w * dpr), Math.ceil((a + wide) * dpr));
    const frameAt = (px: number) => c.in + (px / dpr - a) * (rate / this.zoom);
    const loud = (f: number) => {
      const t = (f - c.in) / rate;
      const left = (c.out - f) / rate;
      return c.gain * Math.min(1, c.fadeIn ? Math.max(0, t / c.fadeIn) : 1, c.fadeOut ? Math.max(0, left / c.fadeOut) : 1);
    };
    g.fillStyle = rgba(tint, 0.95);
    g.strokeStyle = rgba(tint, 0.95);
    if (perPx < 1.5) {
      // Close enough to see the wave itself, and where it crosses the middle.
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(Math.max(a, 0), Math.round(mid), Math.min(wide, w), 1);
      const chs = channelsOf(s);
      g.lineWidth = 1.4;
      g.beginPath();
      const f0 = Math.max(c.in, Math.floor(frameAt(from)) - 1);
      const f1 = Math.min(c.out - 1, Math.ceil(frameAt(to)) + 1);
      for (let f = f0; f <= f1; f++) {
        const v = chs.length > 1 ? (chs[0]![f]! + chs[1]![f]!) / 2 : chs[0]![f]!;
        g.lineTo(a + ((f - c.in) / rate) * this.zoom, mid - clamp(v * loud(f), -1, 1) * half);
      }
      g.stroke();
      return;
    }
    const n = to - from;
    if (n <= 0) return;
    const lo = new Float32Array(n);
    const hi = new Float32Array(n);
    const level = perPx >= s.peaks[1].step ? s.peaks[1] : perPx >= s.peaks[0].step ? s.peaks[0] : null;
    const chs = level ? [] : channelsOf(s);
    for (let i = 0; i < n; i++) {
      const f0 = clamp(frameAt(from + i), c.in, c.out - 1);
      const f1 = clamp(frameAt(from + i + 1), f0 + 1, c.out);
      let min = 0;
      let max = 0;
      if (level) {
        for (let b = Math.floor(f0 / level.step); b <= Math.floor((f1 - 1) / level.step); b++) {
          if (level.min[b]! < min) min = level.min[b]!;
          if (level.max[b]! > max) max = level.max[b]!;
        }
      } else {
        for (const ch of chs)
          for (let f = Math.floor(f0); f < f1; f++) {
            const v = ch[f]!;
            if (v < min) min = v;
            if (v > max) max = v;
          }
      }
      const k = loud(f0);
      lo[i] = Math.max(-1, min * k);
      hi[i] = Math.min(1, max * k);
    }
    g.beginPath();
    for (let i = 0; i < n; i++) g.lineTo((from + i) / dpr, mid - Math.max(hi[i]! * half, 0.4));
    for (let i = n - 1; i >= 0; i--) g.lineTo((from + i) / dpr, mid - Math.min(lo[i]! * half, -0.4));
    g.fill();
  }

  private fades(c: E.Clip, s: Source, a: number, wide: number, y: number, h: number, tint: string, handles: boolean) {
    const { g } = this;
    const px = [c.fadeIn * this.zoom, c.fadeOut * this.zoom] as const;
    const b = a + wide;
    g.fillStyle = 'rgba(0,0,0,0.42)';
    g.strokeStyle = rgba(tint, 0.9);
    g.lineWidth = 1.2;
    for (const [side, len] of [[a, px[0]], [b, -px[1]]] as const) {
      if (Math.abs(len) < 1) continue;
      g.beginPath();
      g.moveTo(side, y);
      g.lineTo(side + len, y);
      g.lineTo(side, y + h);
      g.fill();
      g.beginPath();
      g.moveTo(side, y + h);
      g.lineTo(side + len, y);
      g.stroke();
    }
    if (!handles) return;
    for (const x of [a + px[0] + 9, b - px[1] - 9]) {
      g.beginPath();
      g.arc(x, y + 7, 4, 0, Math.PI * 2);
      g.fillStyle = colors.accent;
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.5)';
      g.stroke();
    }
  }

  /** Where the slice tool would cut. */
  private knife(c: E.Clip) {
    const { g } = this;
    const rate = E.rateOf(c, sourceOf);
    const f = cutFrame(c, this.t(this.mouse!.x), this.mouse!.alt ? 0 : PULL / this.zoom, position());
    const x = Math.round(this.x(c.at + (f - c.in) / rate));
    const { y, h } = this.row(E.laneOf(c));
    g.fillStyle = colors.on;
    g.fillRect(x, y - 4, 1.5, h + 8);
    const label = clock(c.at + (f - c.in) / rate, 3);
    g.font = `10.5px ${fonts.semibold}`;
    const wide = g.measureText(label).width + 12;
    const lx = clamp(x + 6, 4, this.w - wide - 4);
    g.beginPath();
    g.roundRect(lx, y + h - 26, wide, 18, 5);
    g.fill();
    g.fillStyle = '#111';
    g.textBaseline = 'middle';
    g.fillText(label, lx + 6, y + h - 16.5);
  }

  private map(s: ReturnType<typeof useEditor.getState>, end: number) {
    const { g, w, h } = this;
    const k = this.mapScale();
    const y = h - MAP;
    const tall = MAP - 8;
    g.fillStyle = '#121215';
    g.beginPath();
    g.roundRect(PAD - 4, y, w - PAD * 2 + 8, tall, 6);
    g.fill();
    for (const c of s.edit.clips) {
      const src = sourceOf(c.src);
      const a = PAD + (this.shown.get(c.id)?.at ?? c.at) * k;
      const long = Math.max(1, E.lengthOf(c, sourceOf) * k - 1);
      const tint = c.muted ? '#77757A' : src.color;
      const high = (tall - 6) / this.rows;
      const top = y + 3 + (this.shown.get(c.id)?.lane ?? 0) * high;
      const inner = Math.max(1, high - (this.rows > 1 ? 1 : 0));
      g.fillStyle = rgba(tint, s.sel.includes(c.id) ? 0.45 : 0.24);
      g.fillRect(a, top, long, inner);
      const p = src.peaks[1];
      g.fillStyle = rgba(tint, 0.85);
      for (let x = 0; x < long; x += 2) {
        const f = c.in + (x / long) * (c.out - c.in);
        const v = Math.min(1, (p.max[Math.floor(f / p.step)] ?? 0) * c.gain) * Math.max(1, inner - 2);
        g.fillRect(a + x, top + inner / 2 - v / 2, 1, Math.max(0.5, v));
      }
    }
    const v = this.window();
    if (v.b - v.a < w - PAD * 2 - 2) {
      g.fillStyle = 'rgba(13,13,15,0.62)';
      g.fillRect(PAD - 4, y, v.a - PAD + 4, tall);
      g.fillRect(v.b, y, w - PAD + 4 - v.b, tall);
      g.beginPath();
      g.roundRect(v.a, y + 0.5, v.b - v.a, tall - 1, 5);
      g.strokeStyle = this.drag?.kind === 'map' ? colors.accent : 'rgba(242,239,230,0.55)';
      g.lineWidth = 1;
      g.stroke();
    }
    if (end) {
      g.fillStyle = colors.accent;
      g.fillRect(PAD + position() * k, y, 1, tall);
    }
  }

  private head(end: number, y: number, tall: number) {
    const { g } = this;
    if (this.mouse && !this.drag && end && this.mouse.y < RULER) {
      g.fillStyle = 'rgba(242,239,230,0.25)';
      g.fillRect(this.mouse.x, 0, 1, y + tall + 4);
    }
    if (!end) return;
    const x = Math.round(this.x(position()));
    if (x < -8 || x > this.w + 8) return;
    g.fillStyle = colors.accent;
    g.fillRect(x, RULER - 8, 1, y + tall + 4 - RULER + 8);
    g.beginPath();
    g.moveTo(x - 5.5, RULER - 12);
    g.lineTo(x + 6.5, RULER - 12);
    g.lineTo(x + 6.5, RULER - 7);
    g.lineTo(x + 0.5, RULER);
    g.lineTo(x - 5.5, RULER - 7);
    g.fill();
  }
}

const sourceOfSafe = (id: string) => {
  try {
    return sourceOf(id);
  } catch {
    return null;
  }
};
