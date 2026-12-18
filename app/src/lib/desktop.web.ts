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

const FOLDER_KEY = 'pocket.watch.folder';
/** Renders older than this aren't uploaded; 0 = everything in the folder. */
const SINCE_KEY = 'pocket.watch.since';
const SEEN_KEY = 'pocket.watch.seen';
const MAX_SEEN = 5000;

export type WatchMode = 'new' | 'all';

interface WatcherState {
  folder: string | null;
  /** Only renders from when the folder was chosen, or everything in it. */
  mode: WatchMode;
  active: boolean;
  error: string | null;
  uploadedCount: number;
}

const modeNow = (): WatchMode => (isDesktop && localStorage.getItem(SINCE_KEY) === '0' ? 'all' : 'new');

export const useWatcher = create<WatcherState>(() => ({
  folder: isDesktop ? localStorage.getItem(FOLDER_KEY) : null,
  mode: modeNow(),
  active: false,
  error: null,
  uploadedCount: 0,
}));

type Seen = Record<string, string>; // path → "size:mtime" of the last uploaded render
const loadSeen = (): Seen => {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
  } catch {
    return {};
  }
};
const saveSeen = (seen: Seen) => {
  const entries = Object.entries(seen);
  localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(entries.slice(-MAX_SEEN))));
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

/** Reads the file only when its turn in the upload queue comes (a back catalog can be many GB). */
function fileSource(f: AudioFile, quiet: boolean): UploadSource {
  let file: Promise<File> | null = null;
  const load = () =>
    (file ??= import('@tauri-apps/plugin-fs').then(async (fs) => new File([await fs.readFile(f.path)], f.name, { type: mimeOf(f.name), lastModified: f.mtime })));
  const key = `${f.path}|${f.sig}`;
  inFlight.add(key);
  return {
    name: f.name,
    size: f.size,
    mime: mimeOf(f.name),
    exportedAt: f.mtime || undefined,
    quiet,
    readChunk: async (start, end) => (await load()).slice(start, end),
    analyze: async () => analyzeFile(await load()),
    onUploaded: () => {
      inFlight.delete(key);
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
      const { existing } = await api.checkUploads({ files: batch.map((f) => ({ filename: f.name, sizeBytes: f.size })) });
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
    let prev = -1;
    for (let i = 0; i < 120; i++) {
      const f = await statFile(path);
      if (f.size > 0 && f.size === prev) {
        if (isPending(f, loadSeen())) enqueueAll([f]);
        return;
      }
      prev = f.size;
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
  const since = Number(localStorage.getItem(SINCE_KEY) ?? Date.now());
  const files = (await listFolder(folder)).filter((f) => f.mtime > since);
  // Anything touched in the last few seconds may still be rendering: let the watcher settle it.
  const settling = files.filter((f) => Date.now() - f.mtime < 15_000);
  settling.forEach((f) => schedule(f.path));
  enqueueAll(await notInPocket(files.filter((f) => !settling.includes(f))));
}

export async function startWatcher(): Promise<void> {
  const folder = useWatcher.getState().folder;
  if (!isDesktop || !folder) return;
  stopWatcher();
  try {
    const fs = await import('@tauri-apps/plugin-fs');
    unwatch = await fs.watch(
      folder,
      (event) => {
        const t = event.type;
        if (typeof t === 'object' && ('create' in t || 'modify' in t)) event.paths.forEach(schedule);
      },
      { recursive: false, delayMs: 800 },
    );
    useWatcher.setState({ active: true, error: null });
    await catchUp(folder);
  } catch (e) {
    useWatcher.setState({ active: false, error: (e as Error).message ?? String(e) });
  }
}

export function stopWatcher() {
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
  localStorage.setItem(SINCE_KEY, mode === 'all' ? '0' : String(Date.now()));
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
  localStorage.setItem(FOLDER_KEY, dir);
  // Default: only renders from now on. askAboutExisting offers the back catalog.
  localStorage.setItem(SINCE_KEY, String(Date.now()));
  useWatcher.setState({ folder: dir, mode: 'new', uploadedCount: 0 });
  await startWatcher();
  await askAboutExisting();
}

export function clearWatchFolder() {
  stopWatcher();
  localStorage.removeItem(FOLDER_KEY);
  useWatcher.setState({ folder: null, error: null });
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
