// Native (iOS) build: the export-folder watcher is a desktop-only feature (see desktop.web.ts).
import { create } from 'zustand';

export const isDesktop = false;

export const useWatcher = create(() => ({
  folder: null as string | null,
  active: false,
  error: null as string | null,
  uploadedCount: 0,
}));

export async function startWatcher(): Promise<void> {}
export function stopWatcher() {}
export async function chooseWatchFolder(): Promise<void> {}
export function clearWatchFolder() {}
export function installZoomShortcuts() {
  return () => {};
}
