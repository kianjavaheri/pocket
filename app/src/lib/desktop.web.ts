// Desktop (Tauri) integration: watch an export folder (e.g. FL Studio's render folder) and
// upload every new or re-rendered audio file automatically. Only active inside the Tauri shell.
import { create } from 'zustand';

import { ui } from '@/stores/ui';
import { isAudioFile, useUploads } from '@/stores/uploads';
import { fromBrowserFile } from './source';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const FOLDER_KEY = 'pocket.watch.folder';
const SINCE_KEY = 'pocket.watch.since';
const SEEN_KEY = 'pocket.watch.seen';
const MAX_SEEN = 3000;

interface WatcherState {
  folder: string | null;
  active: boolean;
  error: string | null;
  uploadedCount: number;
}

export const useWatcher = create<WatcherState>(() => ({
  folder: isDesktop ? localStorage.getItem(FOLDER_KEY) : null,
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

let unwatch: (() => void) | null = null;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mimeOf = (name: string) => {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', ogg: 'audio/ogg' } as Record<string, string>)[ext] ?? 'audio/wav';
};
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Wait until the DAW has finished writing (size stable), then upload if it's a new render. */
async function handle(path: string) {
  const fs = await import('@tauri-apps/plugin-fs');
  try {
    let prev = -1;
    for (let i = 0; i < 120; i++) {
      const s = await fs.stat(path);
      if (s.size > 0 && s.size === prev) {
        const sig = `${s.size}:${s.mtime?.getTime() ?? 0}`;
        const seen = loadSeen();
        if (seen[path] === sig) return;
        seen[path] = sig;
        saveSeen(seen);
        const name = nameOf(path);
        const bytes = await fs.readFile(path);
        const file = new File([bytes], name, { type: mimeOf(name), lastModified: s.mtime?.getTime() });
        useUploads.getState().enqueue([fromBrowserFile(file)]);
        useWatcher.setState((st) => ({ uploadedCount: st.uploadedCount + 1 }));
        ui.toast(`Uploading ${name} from your export folder`);
        return;
      }
      prev = s.size;
      await sleep(1500);
    }
  } catch {
    // File moved/deleted mid-render — ignore; a later event will pick up the final file.
  }
}

function schedule(path: string) {
  if (!isAudioFile(path) || nameOf(path).startsWith('.')) return;
  clearTimeout(timers.get(path));
  timers.set(
    path,
    setTimeout(() => {
      timers.delete(path);
      void handle(path);
    }, 1200),
  );
}

/** Catch renders that happened while the app was closed. */
async function catchUp(folder: string) {
  const fs = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const since = Number(localStorage.getItem(SINCE_KEY) ?? Date.now());
  const seen = loadSeen();
  for (const entry of await fs.readDir(folder)) {
    if (!entry.isFile || !isAudioFile(entry.name)) continue;
    const path = await join(folder, entry.name);
    const s = await fs.stat(path);
    const sig = `${s.size}:${s.mtime?.getTime() ?? 0}`;
    if (seen[path] !== sig && (s.mtime?.getTime() ?? 0) > since) schedule(path);
  }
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

export async function chooseWatchFolder(): Promise<void> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title: 'Choose your export folder' });
  if (typeof dir !== 'string') return;
  localStorage.setItem(FOLDER_KEY, dir);
  // Only renders from now on — don't upload the whole back catalog in the folder.
  localStorage.setItem(SINCE_KEY, String(Date.now()));
  useWatcher.setState({ folder: dir, uploadedCount: 0 });
  await startWatcher();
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
  if (!isDesktop || !/Mac/i.test(navigator.platform)) return () => {};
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
