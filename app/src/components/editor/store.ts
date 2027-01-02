// The editor's project, and every change to it. Lives outside the page, so it's still there after
// looking at another tab.
import * as E from '@shared/edit';
import type { Track, TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { ui } from '@/stores/ui';
import { canOpen, channelsOf, isSilent, keepOnly, letGo, openDropped, openFromLibrary, type Source, sourceOf } from './sources';

export type Tool = 'move' | 'slice' | 'slip' | 'mute' | 'select';
type Step = { edit: E.Edit; sel: string[] };

interface EditorState {
  edit: E.Edit;
  /** Selected clips. */
  sel: string[];
  past: Step[];
  future: Step[];
  tool: Tool;
  /** Cuts and clips land on bars, sections and each other. */
  snap: boolean;
  /** Typed by hand; otherwise the first file's name. */
  name: string | null;
  /** Files being opened. */
  opening: string[];
  /** Files that couldn't be added, or have nothing to hear: said on the page until it's read. */
  problems: { id: number; name: string; text: string }[];
  /** The saved project this is, and whether what's on screen is in it. */
  project: string | null;
  saved: 'yes' | 'saving' | 'failed' | null;
  playing: boolean;
  /** Computer: something was done in it since it was opened. Until then the music goes on (common.tsx). */
  working: boolean;
  loop: boolean;
  /** Computer: the ruler and the clock count bars instead of time (barClock.ts). */
  bars: boolean;
  /** Bumped whenever the playhead is put somewhere (not while it runs). */
  moved: number;
  /** Phone: the layer the buttons and the list work on. */
  layer: number;
  /** The frame to show while a cut is being dragged, instead of the one at the playhead. */
  peek: { src: string; time: number } | null;
}

const FRESH = { edit: E.EMPTY, sel: [], past: [], future: [], name: null, opening: [], problems: [], project: null, saved: null, playing: false, working: false, layer: 0, peek: null } satisfies Partial<EditorState>;
export const useEditor = create<EditorState>(() => ({ ...FRESH, tool: 'move', snap: true, loop: false, bars: false, moved: 0 }));
const get = useEditor.getState;
const set = useEditor.setState;

/** The phone's layer: the one that was tapped, while there's something on it. */
export const layerOf = (edit: E.Edit, layer: number) => (edit.clips.some((c) => E.laneOf(c) === layer) ? layer : E.laneOf(edit.clips[0] ?? ({} as E.Clip)));
export const total = () => E.totalOf(get().edit, sourceOf);
/** The clip at a moment, from its start to its end: what the loop button on the phone keeps playing. */
export function clipAround(t: number): { start: number; end: number } | null {
  const { edit, layer } = get();
  const clips = E.inLane(edit, layerOf(edit, layer));
  const c = clips.findLast((x) => x.at <= t + 1e-4) ?? clips[0];
  return c ? { start: c.at, end: E.endOf(c, sourceOf) } : null;
}
export const projectName = (s: EditorState) => s.name ?? (s.edit.sources[0] ? sourceOf(s.edit.sources[0]).name : '');

// ---------------------------------------------------------------- undo

const MAX_STEPS = 300;
let burst = { key: '', at: 0 };

/** Makes a change that can be undone. Changes with the same `key` right after each other (dragging a slider) are one step. */
export function change(edit: E.Edit, sel?: string[], key = '') {
  const s = get();
  if (edit === s.edit) return;
  const now = Date.now();
  const same = !!key && key === burst.key && now - burst.at < 900;
  burst = { key, at: now };
  record(same ? null : { edit: s.edit, sel: s.sel }, edit, sel ?? s.sel);
}

function record(before: Step | null, edit: E.Edit, sel: string[]) {
  const ids = new Set(edit.clips.map((c) => c.id));
  const past = before ? [...get().past, before].slice(-MAX_STEPS) : get().past;
  set({ edit, sel: sel.filter((id) => ids.has(id)), past, future: [] });
  // Files only an undone step still knew about.
  keepOnly(new Set([edit, ...past.map((p) => p.edit)].flatMap((e) => [...e.sources, ...e.clips.map((c) => c.src)])));
}

/** While dragging: shows the change without a step for every pixel. */
let start: Step | null = null;
export function during(edit: E.Edit, sel?: string[]) {
  const s = get();
  start ??= { edit: s.edit, sel: s.sel };
  if (edit !== s.edit || sel) set({ edit, sel: sel ?? s.sel });
}
/** Where the clips were before the drag. */
export const before = () => start?.edit ?? get().edit;
export function endDrag(keep = true) {
  const from = start;
  start = null;
  if (!from) return;
  const { edit, sel } = get();
  if (!keep) return set(from);
  if (JSON.stringify(edit.clips) === JSON.stringify(from.edit.clips)) return set({ edit: from.edit });
  burst = { key: '', at: 0 };
  record(from, edit, sel);
}
export const dragging = () => !!start;

function step(from: 'past' | 'future') {
  if (start) return;
  const s = get();
  const to = s[from][s[from].length - 1];
  if (!to) return;
  burst = { key: '', at: 0 };
  const now = { edit: s.edit, sel: s.sel };
  const rest = s[from].slice(0, -1);
  set(from === 'past' ? { ...to, past: rest, future: [...s.future, now] } : { ...to, future: rest, past: [...s.past, now] });
}
export const undo = () => step('past');
export const redo = () => step('future');

// ---------------------------------------------------------------- files

let problemCount = 0;
export const dismissProblem = (id: number) => set({ problems: get().problems.filter((p) => p.id !== id) });
function problem(name: string, text: string) {
  const id = ++problemCount;
  set({ problems: [...get().problems.filter((p) => p.name !== name), { id, name, text }].slice(-4) });
}

async function open(name: string, job: () => Promise<Source>): Promise<Source | null> {
  set({ opening: [...get().opening, name] });
  try {
    return await job();
  } catch (e) {
    problem(name, `wasn’t added. ${(e as Error).message || 'It couldn’t be opened.'}`);
    return null;
  } finally {
    const left = [...get().opening];
    const i = left.indexOf(name);
    if (i >= 0) left.splice(i, 1);
    set({ opening: left });
  }
}
const add = (sources: Source[]) => {
  change(E.addSources(get().edit, sources, sourceOf), []);
};

/** One at a time: two long files decoded at once could be too much. */
let queue: Promise<unknown> = Promise.resolve();
/** Goes up when the project is closed: files still being opened for it aren't wanted any more. */
let session = 0;
export const sessionNow = () => session;
/** Runs after the files that are being opened now. */
export const inLine = (job: () => Promise<void>) => (queue = queue.then(job));
const enqueue = (name: string, job: () => Promise<Source>) => {
  const mine = session;
  queue = queue.then(async () => {
    if (mine !== session) return;
    const s = await open(name, job);
    if (s && mine === session) {
      add([s]);
      if (isSilent(s)) problem(name, 'was added, but there’s nothing to hear in it: its sound is silent all the way through.');
    } else if (s) letGo(s.id);
  });
  return queue;
};
export function addFiles(files: File[]) {
  const ok = files.filter(canOpen);
  if (ok.length < files.length) ui.toast(ok.length ? `Skipped ${files.length - ok.length} that aren’t audio or video` : 'The editor opens audio and video files');
  for (const f of ok) void enqueue(f.name, () => openDropped(f));
}
export const addSong = (t: Track, v: TrackVersion) => enqueue(t.title, () => openFromLibrary(t, v));

export function closeProject() {
  session++;
  start = null;
  // What was waiting to be opened is dropped with it.
  queue = Promise.resolve();
  set(FRESH);
  keepOnly(new Set());
}

// ---------------------------------------------------------------- what the buttons do

/** The selected clips, or all of them. */
export const picked = () => {
  const { sel, edit } = get();
  return sel.length ? edit.clips.filter((c) => sel.includes(c.id)) : edit.clips;
};
export const remove = (ids = get().sel) => ids.length && change(E.removeClips(get().edit, ids, sourceOf));
export const setClips = (ids: string[], p: Partial<E.Clip>, key?: string) => change(E.patchClips(get().edit, ids, p), undefined, key);
export function toggleMute(ids = get().sel) {
  const on = get().edit.clips.some((c) => ids.includes(c.id) && !c.muted);
  if (ids.length) setClips(ids, { muted: on || undefined });
}
/** The selected clips, or all of them. Dragging the slider is one step to undo. */
export function setSpeed(ids: string[], speed: number, keepPitch: boolean) {
  const e = get().edit;
  change(E.setSpeed(e, ids, speed, keepPitch, sourceOf), undefined, `speed ${ids.join()}`);
}
/** To the layer below (or a new one), or back up. */
export function shiftLayer(by: 1 | -1, ids = get().sel) {
  const { edit } = get();
  if (!ids.length) return;
  const next = E.moveClips(edit, ids, 0, sourceOf, by);
  if (JSON.stringify(next.clips) !== JSON.stringify(edit.clips)) change(next, ids);
}
export function duplicate(ids = get().sel) {
  if (!ids.length) return;
  const made = E.cloneClips(get().edit, ids, sourceOf);
  change(made.edit, made.ids);
}
let clipboard: E.Clip[] = [];
export function copy() {
  const { sel, edit } = get();
  if (sel.length) clipboard = edit.clips.filter((c) => sel.includes(c.id));
  return sel.length > 0;
}
export function paste(at: number) {
  // The file it came from may have been let go since.
  const from = clipboard.filter((c) => {
    try {
      return !!sourceOf(c.src);
    } catch {
      return false;
    }
  });
  if (!from.length) return;
  const { edit, sel } = get();
  const lane = Math.min(...from.map(E.laneOf));
  const there = E.inLane(edit, lane);
  // Behind what's selected on that layer, or behind the clip at the playhead. On top of others: right at the playhead.
  const after = there.findLast((c) => sel.includes(c.id)) ?? (lane ? undefined : there.findLast((c) => c.at < at));
  const made = E.pasteClips(edit, from, after ? E.endOf(after, sourceOf) : lane ? at : 0, sourceOf);
  change(made.edit, made.ids);
}

/** A sample of the clip's file for a cut at `t` seconds of the track. `reach`: how far away a bar line pulls. */
export function cutFrame(c: E.Clip, t: number, reach: number, playhead?: number): number {
  const s = sourceOf(c.src);
  const speed = E.speedOf(c);
  const time = c.in / s.rate + (t - c.at) * speed;
  const channels = channelsOf(s);
  // The iPhone leaves the sound on disk: it cuts right there, and the tiny fade at a cut keeps it from clicking.
  const quiet = (at: number) => (channels.length ? E.zeroNear(channels, at * s.rate, s.rate) : Math.round(at * s.rate));
  if (!reach) return Math.round(time * s.rate);
  if (get().snap) {
    const line = E.linesNear(s, time, reach * speed);
    // Exactly on the bar: cuts there have to stay in time.
    if (line !== null) return Math.round(line * s.rate);
    if (playhead !== undefined && Math.abs(playhead - t) < reach) return quiet(time + (playhead - t) * speed);
  }
  return quiet(time);
}

export function sliceAt(t: number, only?: string) {
  const { edit, sel } = get();
  const c = only ? edit.clips.find((x) => x.id === only) : E.clipAt(edit, t, sourceOf, (x) => sel.includes(x.id));
  if (!c) return;
  const { edit: next, made } = E.sliceClip(edit, c.id, cutFrame(c, t, 0.005), sourceOf);
  if (made) change(next, sel.includes(c.id) ? [...sel, made] : sel);
}

export function removeSilence(everywhere: boolean) {
  const { edit } = get();
  const clips = picked();
  const parts = new Map<string, [number, number][]>();
  let cut = 0;
  for (const c of clips) {
    const s = sourceOf(c.src);
    const channels = channelsOf(s);
    const near = (f: number) => Math.max(c.in, Math.min(c.out, E.zeroNear(channels, f, s.rate)));
    const found = E.soundIn(channels, c.in, c.out, s.rate, everywhere ? { db: -48, room: 0.08, gap: 0.5 } : { db: -60, room: 0.01 })
      .map(([a, b]) => [a === c.in ? a : near(a), b === c.out ? b : near(b)] as [number, number])
      .filter(([a, b]) => b - a >= E.MIN_CLIP * E.rateOf(c, sourceOf));
    const kept = found.reduce((n, [a, b]) => n + b - a, 0);
    // A hair less isn't worth a cut.
    if (c.out - c.in - kept < 0.02 * s.rate) continue;
    cut += (c.out - c.in - kept) / E.rateOf(c, sourceOf);
    parts.set(c.id, found);
  }
  if (!parts.size) return ui.toast(everywhere ? 'No silence in there.' : 'No silence at the start or end.');
  const silent = clips.every((c) => parts.get(c.id)?.length === 0);
  if (silent) return ui.toast('That’s silent all the way through.');
  const next = E.keepParts(edit, parts, sourceOf);
  if (next === edit) return ui.toast('That would make too many clips.');
  change(next, []);
  ui.toast(`Cut ${cut < 10 ? cut.toFixed(1) : Math.round(cut)} s of silence`, { label: 'Undo', onPress: undo });
}
