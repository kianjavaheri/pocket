// Desktop (Tauri) integration: watch an export folder (e.g. FL Studio's render folder) and
// upload every new or re-rendered audio file automatically. Only active inside the Tauri shell.
import { create } from 'zustand';

import { ui } from '@/stores/ui';
import { isAudioFile, useUploads } from '@/stores/uploads';
import { api } from './api';
import type { UploadSource } from './source';
import { analyzeFile } from './source.web';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
/** macOS desktop app: content runs under the window buttons (overlay title bar). */
export const isMacDesktop = isDesktop && isMac;
/** Shortcut prefix for labels: "⌘" on a Mac, "Ctrl+" elsewhere. */
export const modKey = isMac ? '⌘' : 'Ctrl+';

/** Whose folder it is: each account on this computer has its own (their uploads must never mix). */
let owner = '';
const FOLDER = 'pocket.watch.folder';
/** Renders older than this aren't uploaded; 0 = everything in the folder. */
const SINCE = 'pocket.watch.since';
const SEEN = 'pocket.watch.seen';
const keyOf = (name: string) => `${name}.${owner}`;
const MAX_SEEN = 5000;

/** Settings from before they were kept per account go to whoever is signed in first. */
function adoptOldSettings() {
  for (const name of [FOLDER, SINCE, SEEN]) {
    const old = localStorage.getItem(name);
    if (old === null) continue;
    if (localStorage.getItem(keyOf(name)) === null) localStorage.setItem(keyOf(name), old);
    localStorage.removeItem(name);
  }
}

export type WatchMode = 'new' | 'all';

interface WatcherState {
  folder: string | null;
  /** Only renders from when the folder was chosen, or everything in it. */
  mode: WatchMode;
  active: boolean;
  error: string | null;
  uploadedCount: number;
}

const modeNow = (): WatchMode => (isDesktop && localStorage.getItem(keyOf(SINCE)) === '0' ? 'all' : 'new');

export const useWatcher = create<WatcherState>(() => ({
  folder: null, // read in startWatcher, once it's known who's signed in
  mode: 'new',
  active: false,
  error: null,
  uploadedCount: 0,
}));

type Seen = Record<string, string>; // path → "size:mtime" of the last uploaded render
const loadSeen = (): Seen => {
  try {
    return JSON.parse(localStorage.getItem(keyOf(SEEN)) ?? '{}');
  } catch {
    return {};
  }
};
const saveSeen = (seen: Seen) => {
  const entries = Object.entries(seen);
  localStorage.setItem(keyOf(SEEN), JSON.stringify(Object.fromEntries(entries.slice(-MAX_SEEN))));
};
const markSeen = (files: AudioFile[]) => {
  if (!files.length) return;
  const seen = loadSeen();
  for (const f of files) {
    delete seen[f.path]; // re-insert so it counts as recent for MAX_SEEN trimming
    seen[f.path] = f.sig;
  }
  saveSeen(seen);
};

let unwatch: (() => void) | null = null;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** "path|sig" of files queued for upload but not on the server yet. */
const inFlight = new Set<string>();
/** Cancelled by hand: not picked up again by itself until the next launch. */
const dismissed = new Set<string>();
/** Some upload from the folder failed: look again when there's a reason to think it would work. */
let someFailed = false;
/** Files whose WAV header looked unfinished once. A second look at the same file takes it as it is. */
const lookedUnfinished = new Set<string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mimeOf = (name: string) => {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', ogg: 'audio/ogg' } as Record<string, string>)[ext] ?? 'audio/wav';
};
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
const wanted = (name: string) => isAudioFile(name) && !name.startsWith('.');

interface AudioFile {
  path: string;
  name: string;
  size: number;
  mtime: number;
  sig: string;
}

async function statFile(path: string): Promise<AudioFile> {
  const fs = await import('@tauri-apps/plugin-fs');
  const s = await fs.stat(path);
  const mtime = s.mtime?.getTime() ?? 0;
  return { path, name: nameOf(path), size: s.size, mtime, sig: `${s.size}:${mtime}` };
}

async function listFolder(folder: string): Promise<AudioFile[]> {
  const fs = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const out: AudioFile[] = [];
  for (const entry of await fs.readDir(folder)) {
    if (!entry.isFile || !wanted(entry.name)) continue;
    try {
      out.push(await statFile(await join(folder, entry.name)));
    } catch {
      // Deleted while listing.
    }
  }
  return out;
}

/** A WAV says how long it is at the start; renderers fill that in (or correct it) when they finish. */
function unfinishedWav(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF') return false;
  const says = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  return says === 0 || (says !== 0xffffffff && says + 8 > bytes.length + 1);
}

/** Reads the file only when its turn in the upload queue comes (a back catalog can be many GB). */
function fileSource(f: AudioFile, quiet: boolean): UploadSource {
  let file: Promise<File> | null = null;
  const key = `${f.path}|${f.sig}`;
  const read = async () => {
    const fs = await import('@tauri-apps/plugin-fs');
    const bytes = await fs.readFile(f.path);
    const suspect = unfinishedWav(bytes) && !lookedUnfinished.has(key);
    // Rendered again (or still being written) since it was queued: drop this one, the finished file goes instead.
    if (suspect || bytes.length !== f.size || (await statFile(f.path)).sig !== f.sig) {
      if (suspect) lookedUnfinished.add(key);
      setTimeout(() => schedule(f.path), suspect ? 5000 : 0);
      throw Object.assign(new Error('This file changed while it was waiting.'), { name: 'SourceChanged' });
    }
    return new File([bytes], f.name, { type: mimeOf(f.name), lastModified: f.mtime });
  };
  const load = () => (file ??= read());
  inFlight.add(key);
  return {
    key: f.path,
    prepare: async () => {
      inFlight.add(key); // again, on a retry
      file = null;
      await load();
    },
    onDropped: (why) => {
      inFlight.delete(key);
      file = null;
      if (why === 'cancelled') dismissed.add(key);
      else someFailed = true;
    },
    name: f.name,
    size: f.size,
    mime: mimeOf(f.name),
    exportedAt: f.mtime || undefined,
    quiet,
    readChunk: async (start, end) => (await load()).slice(start, end),
    analyze: async () => analyzeFile(await load()),
    onUploaded: () => {
      inFlight.delete(key);
      file = null; // the list keeps finished uploads for a moment; don't hold a whole WAV with them
      markSeen([f]);
      useWatcher.setState((st) => ({ uploadedCount: st.uploadedCount + 1 }));
    },
  };
}

const isPending = (f: AudioFile, seen: Seen) => seen[f.path] !== f.sig && !inFlight.has(`${f.path}|${f.sig}`);

/** Files not uploaded from here yet and not already in Pocket (dragged in, or from another computer). */
async function notInPocket(files: AudioFile[]): Promise<AudioFile[]> {
  const seen = loadSeen();
  const fresh = files.filter((f) => isPending(f, seen));
  const known: AudioFile[] = [];
  for (let i = 0; i < fresh.length; i += 2000) {
    const batch = fresh.slice(i, i + 2000);
    try {
      const { existing } = await api.checkUploads({ files: batch.map((f) => ({ filename: f.name, sizeBytes: f.size, modifiedAt: f.mtime || undefined })) });
      existing.forEach((j) => known.push(batch[j]!));
    } catch {
      // Offline or older server: upload anyway; the server still drops exact duplicates.
    }
  }
  markSeen(known);
  const skip = new Set(known);
  return fresh.filter((f) => !skip.has(f));
}

/** Queue files oldest first, so versions of the same song arrive in render order. */
function enqueueAll(files: AudioFile[]) {
  const sorted = [...files].sort((a, b) => a.mtime - b.mtime);
  useUploads.getState().enqueue(sorted.map((f) => fileSource(f, sorted.length > 1)));
  if (sorted.length) ui.toast(sorted.length === 1 ? `Uploading ${sorted[0]!.name} from your export folder` : `Uploading ${sorted.length} files from your export folder`);
}

/** Wait until the DAW has finished writing (size stable), then upload if it's a new render. */
async function handle(path: string) {
  try {
    let prev = '';
    let still = 0;
    for (let i = 0; i < 400; i++) {
      const f = await statFile(path);
      // A heavy render can pause for a moment, so "stopped changing" takes a few looks.
      still = f.size > 0 && f.sig === prev ? still + 1 : 0;
      if (still >= 2) {
        if (!isPending(f, loadSeen())) return;
        // A file moved in here may have been uploaded from somewhere else before.
        const fresh = await notInPocket([f]);
        if (!fresh.length) ui.toast(`${f.name} is already in Pocket`);
        else if (isPending(f, loadSeen())) enqueueAll(fresh); // (still: another look at it may have been quicker)
        return;
      }
      prev = f.sig;
      await sleep(1500);
    }
  } catch {
    // File moved/deleted mid-render — ignore; a later event will pick up the final file.
  }
}

function schedule(path: string) {
  if (!wanted(nameOf(path))) return;
  clearTimeout(timers.get(path));
  timers.set(
    path,
    setTimeout(() => {
      timers.delete(path);
      void handle(path);
    }, 1200),
  );
}

/** Catch renders that happened while the app was closed (or the whole folder, in "all" mode). */
async function catchUp(folder: string) {
  someFailed = false;
  const since = Number(localStorage.getItem(keyOf(SINCE)) ?? Date.now());
  const files = (await listFolder(folder)).filter((f) => f.mtime > since && !dismissed.has(`${f.path}|${f.sig}`));
  // Anything touched in the last few seconds may still be rendering: let the watcher settle it.
  const settling = files.filter((f) => Date.now() - f.mtime < 15_000);
  settling.forEach((f) => schedule(f.path));
  enqueueAll(await notInPocket(files.filter((f) => !settling.includes(f))));
}

export async function startWatcher(userId: string): Promise<void> {
  if (!isDesktop) return;
  owner = userId;
  adoptOldSettings();
  useWatcher.setState({ folder: localStorage.getItem(keyOf(FOLDER)), mode: modeNow(), error: null, uploadedCount: 0 });
  installRecovery();
  await watchFolder();
}

let recovering = false;
/** Back online, or back at the computer (a drive plugged in?): pick up what didn't work before. */
function installRecovery() {
  if (recovering) return;
  recovering = true;
  const again = () => {
    const { folder, active, error } = useWatcher.getState();
    if (!owner || !folder) return;
    if (!active && error) void watchFolder();
    else if (active && someFailed) void catchUp(folder).catch(() => {});
  };
  window.addEventListener('online', again);
  window.addEventListener('focus', again);
}

async function watchFolder(): Promise<void> {
  const folder = useWatcher.getState().folder;
  if (!folder) return;
  endWatch();
  try {
    const fs = await import('@tauri-apps/plugin-fs');
    unwatch = await fs.watch(
      folder,
      (event) => {
        const t = event.type;
        // A Finder tag, or just opening an old bounce, changes a file's metadata: that's not a new export.
        const touched = typeof t === 'object' && 'modify' in t && t.modify.kind === 'metadata';
        if (typeof t === 'object' && ('create' in t || 'modify' in t) && !touched) event.paths.forEach(schedule);
      },
      { recursive: false, delayMs: 800 },
    );
    useWatcher.setState({ active: true, error: null });
    await catchUp(folder);
  } catch (e) {
    useWatcher.setState({ active: false, error: (e as Error).message ?? String(e) });
  }
}

/** Signed out: nothing from this folder may go to the next account. */
export function stopWatcher() {
  endWatch();
  owner = '';
  inFlight.clear();
  dismissed.clear();
  someFailed = false;
  useWatcher.setState({ folder: null, error: null });
}

function endWatch() {
  unwatch?.();
  unwatch = null;
  timers.forEach(clearTimeout);
  timers.clear();
  useWatcher.setState({ active: false });
}

/** How many files in the watched folder aren't in Pocket yet. */
export async function countExisting(): Promise<number> {
  const folder = useWatcher.getState().folder;
  if (!folder) return 0;
  return (await notInPocket(await listFolder(folder))).length;
}

/**
 * Switch between uploading only new renders and mirroring everything in the folder. "all" also
 * survives restarts: whatever didn't finish uploading is picked up on the next launch.
 */
export async function setWatchMode(mode: WatchMode): Promise<void> {
  localStorage.setItem(keyOf(SINCE), mode === 'all' ? '0' : String(Date.now()));
  useWatcher.setState({ mode });
  const folder = useWatcher.getState().folder;
  if (mode === 'all' && folder) {
    const files = await notInPocket(await listFolder(folder));
    if (files.length) enqueueAll(files);
    else ui.toast('Everything in this folder is already in Pocket');
  }
}

/**
 * What to upload: only new exports, or everything already in the folder too. After choosing a
 * folder it only asks when there's something to bring in; from settings it always opens.
 */
export async function askAboutExisting(always = false): Promise<void> {
  const n = await countExisting().catch(() => 0);
  if (!n && !always) return;
  const mode = useWatcher.getState().mode;
  ui.actions({
    title: n ? `${n} file${n === 1 ? '' : 's'} in this folder ${n === 1 ? 'isn’t' : 'aren’t'} in Pocket` : 'Upload from this folder',
    subtitle: 'New exports upload either way.',
    actions: [
      { label: 'Only new exports', selected: mode === 'new', onPress: () => void setWatchMode('new') },
      { label: n ? `Upload all ${n} too` : 'Everything in the folder', selected: mode === 'all', onPress: () => void setWatchMode('all') },
    ],
  });
}

export async function chooseWatchFolder(): Promise<void> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title: 'Choose your export folder' });
  if (typeof dir !== 'string') return;
  localStorage.setItem(keyOf(FOLDER), dir);
  // Default: only renders from now on. askAboutExisting offers the back catalog.
  localStorage.setItem(keyOf(SINCE), String(Date.now()));
  useWatcher.setState({ folder: dir, mode: 'new', uploadedCount: 0 });
  await watchFolder();
  await askAboutExisting();
}

export function clearWatchFolder() {
  endWatch();
  localStorage.removeItem(keyOf(FOLDER));
  useWatcher.setState({ folder: null, error: null });
}

/** A file Pocket itself saved into the watched folder isn't a new export. */
export async function markSaved(path: string) {
  if (owner) markSeen([await statFile(path)]);
}

// ---------------------------------------------------------------- opening at login, running in the background

/** Both are kept by the desktop shell (desktop/src-tauri/src/lib.rs), which needs them before the page is up. */
export const useBackground = create(() => ({ openAtLogin: false, keepRunning: false }));

export async function loadBackground(): Promise<void> {
  if (!isDesktop) return;
  const { invoke } = await import('@tauri-apps/api/core');
  useBackground.setState(await invoke<{ openAtLogin: boolean; keepRunning: boolean }>('background_settings'));
}

export async function setBackground(patch: { openAtLogin?: boolean; keepRunning?: boolean }): Promise<void> {
  const before = useBackground.getState();
  useBackground.setState(patch);
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    if (patch.openAtLogin !== undefined) await invoke('set_open_at_login', { on: patch.openAtLogin });
    if (patch.keepRunning !== undefined) await invoke('set_keep_running', { on: patch.keepRunning });
  } catch (e) {
    useBackground.setState(before);
    ui.toast('Could not change that setting.');
    console.warn('background setting', e);
  }
}

// ---------------------------------------------------------------- zoom (⌘+ / ⌘− / ⌘0)

const ZOOM_KEY = 'pocket.zoom';
const ZOOM_STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
let zoom = 1;

async function applyZoom(next: number) {
  zoom = next;
  localStorage.setItem(ZOOM_KEY, String(next));
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().setZoom(next);
}

const CLICKABLE_TAGS = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY']);
const INTERACTIVE_ROLES = new Set(['button', 'link', 'menuitem', 'tab', 'checkbox', 'radio', 'switch', 'option']);

function isDragRegionEvent(e: MouseEvent): boolean {
  const path = e.composedPath();
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const attr = node.getAttribute('data-tauri-drag-region');
    const clickable =
      CLICKABLE_TAGS.has(node.tagName) ||
      (node.hasAttribute('contenteditable') && node.getAttribute('contenteditable') !== 'false') ||
      (node.hasAttribute('tabindex') && node.getAttribute('tabindex') !== '-1') ||
      INTERACTIVE_ROLES.has(node.getAttribute('role') ?? '');
    if (clickable && attr === null) return false;
    if (attr === null) continue;
    if (attr === 'false') return false;
    if (attr === 'deep') return true;
    if (attr === '' || attr === 'true') return node === path[0];
  }
  return false;
}

/**
 * Intercepts double-clicks on macOS titlebar drag regions before Tauri's default `zoom:` handler
 * so our non-blocking frame animation resizes the WKWebView live on every frame.
 */
function installSmoothWindowZoom() {
  if (!isMacDesktop) return () => {};
  let downX = 0;
  let downY = 0;
  const onDown = (e: MouseEvent) => {
    if (e.button === 0 && e.detail === 2 && isDragRegionEvent(e)) {
      downX = e.clientX;
      downY = e.clientY;
    }
  };
  const onUp = (e: MouseEvent) => {
    if (e.button !== 0 || e.detail !== 2) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;
    if (!isDragRegionEvent(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('toggle_zoom_animated'));
  };
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mouseup', onUp, true);
  return () => {
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('mouseup', onUp, true);
  };
}

/** Desktop app only — in a browser, the browser's own zoom already handles these keys. */
export function installZoomShortcuts() {
  if (!isDesktop) return () => {};
  const uninstallWindowZoom = installSmoothWindowZoom();
  const saved = Number(localStorage.getItem(ZOOM_KEY));
  if (saved && saved !== 1) void applyZoom(saved);
  const onKey = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const i = ZOOM_STEPS.findIndex((z) => z >= zoom - 0.001);
    if (e.key === '=' || e.key === '+') {
      e.preventDefault();
      void applyZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, (ZOOM_STEPS[i] === zoom ? i : i - 1) + 1)]!);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      void applyZoom(ZOOM_STEPS[Math.max(0, i - 1)]!);
    } else if (e.key === '0') {
      e.preventDefault();
      void applyZoom(1);
    }
  };
  window.addEventListener('keydown', onKey);
  return () => {
    uninstallWindowZoom();
    window.removeEventListener('keydown', onKey);
  };
}
