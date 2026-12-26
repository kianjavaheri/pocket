// Native (iOS) build: the export-folder watcher is a desktop-only feature (see desktop.web.ts).
import { create } from 'zustand';

export const isDesktop = false;
export const isMacDesktop = false;
export const modKey = '⌘';

export type WatchMode = 'new' | 'all';

export const useWatcher = create(() => ({
  folder: null as string | null,
  mode: 'new' as WatchMode,
  active: false,
  error: null as string | null,
  uploadedCount: 0,
}));

export async function startWatcher(_userId: string): Promise<void> {}
/** Files Pocket itself saved: the export-folder watcher leaves them alone. */
export async function markSaved(_path: string): Promise<void> {}
export function stopWatcher() {}
export async function chooseWatchFolder(): Promise<void> {}
export function clearWatchFolder() {}
export async function setWatchMode(_mode: WatchMode): Promise<void> {}
export async function askAboutExisting(_always?: boolean): Promise<void> {}
export async function countExisting(): Promise<number> {
  return 0;
}
/** Opening at login, and staying open with the window closed. */
export const useBackground = create(() => ({ openAtLogin: false, keepRunning: false }));
export async function loadBackground(): Promise<void> {}
export async function setBackground(_patch: { openAtLogin?: boolean; keepRunning?: boolean }): Promise<void> {}
export function installZoomShortcuts() {
  return () => {};
}
