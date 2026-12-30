// The desktop app around the page (Tauri): its settings, zoom and window. The export folder is in exportWatcher.web.ts.
import { create } from 'zustand';

import { ui } from '@/stores/ui';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
/** macOS desktop app: content runs under the window buttons (overlay title bar). */
export const isMacDesktop = isDesktop && isMac;
/** Shortcut prefix for labels: "⌘" on a Mac, "Ctrl+" elsewhere. */
export const modKey = isMac ? '⌘' : 'Ctrl+';
/** "⇧⌘B", or "Ctrl+Shift+B". */
export const shiftKeys = (key: string) => (isMac ? `⇧⌘${key}` : `Ctrl+Shift+${key}`);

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

/** A link to another site: in the browser, also from the desktop app. */
export async function openOutside(link: string): Promise<void> {
  if (!isDesktop) return void window.open(link, '_blank', 'noopener,noreferrer');
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_link', { link });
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

async function toggleFullscreen() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
}

/** Desktop app only — in a browser, the browser's own zoom already handles these keys. */
export function installZoomShortcuts() {
  if (!isDesktop) return () => {};
  const uninstallWindowZoom = installSmoothWindowZoom();
  const saved = Number(localStorage.getItem(ZOOM_KEY));
  if (saved && saved !== 1) void applyZoom(saved);
  const onKey = (e: KeyboardEvent) => {
    // A browser does this by itself, a window of our own doesn't. (On a Mac it's the system's, and in the View menu.)
    if (e.key === 'F11' && !isMac) {
      e.preventDefault();
      if (!e.repeat) void toggleFullscreen();
      return;
    }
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
  // Capture: text fields keep their key presses to themselves.
  window.addEventListener('keydown', onKey, true);
  return () => {
    uninstallWindowZoom();
    window.removeEventListener('keydown', onKey, true);
  };
}
