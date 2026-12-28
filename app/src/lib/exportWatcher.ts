// iPhone: there's no folder to watch (see exportWatcher.web.ts). The same names, doing nothing.
import type { Collection, Track } from '@shared/types';
import { create } from 'zustand';

import type { FolderLink, Index, Question } from './exportFiles';

export type WatchMode = 'new' | 'all';
export interface Entry {
  path: string;
  size: number;
  mtime: number;
}

export const useWatcher = create(() => ({
  folder: null as string | null,
  mode: 'new' as WatchMode,
  active: false,
  error: null as string | null,
  uploadedCount: 0,
  files: [] as Entry[],
  folders: [] as Entry[],
  capped: false,
  looked: false,
  known: new Map() as Index,
  questions: [] as Question[],
  links: [] as FolderLink[],
}));

const none = 'Only in the desktop app.';
export async function startWatcher(_userId: string): Promise<void> {}
export function stopWatcher() {}
export async function chooseWatchFolder(): Promise<void> {}
export function clearWatchFolder() {}
export async function setWatchMode(_mode: WatchMode): Promise<void> {}
export async function askAboutExisting(_always?: boolean): Promise<void> {}
/** Files Pocket itself saved: they aren't new exports. */
export async function markSaved(_path: string, _track: string | null): Promise<void> {}
export function trackMerged(_from: string, _to: string) {}
export function answered(_q: Question) {}
export async function uploadFiles(_paths: string[]): Promise<number> {
  return 0;
}
export const songsIn = (_folder: string, _deep: boolean): Entry[] => [];
export async function folderToCollection(_folder: string, _name: string, _deep: boolean, _keep: boolean): Promise<Collection> {
  throw new Error(none);
}
export async function moveFiles(_pairs: [from: string, to: string][]): Promise<{ done: [string, string][]; error: string | null }> {
  return { done: [], error: none };
}
export async function makeFolder(_path: string): Promise<string | null> {
  return none;
}
export const songsOnlyIn = (_paths: string[]): Track[] => [];
export async function trashFiles(_paths: string[]): Promise<string | null> {
  return none;
}
export async function showInFinder(_path: string): Promise<void> {}
export async function lookNow(): Promise<void> {}
export function stopAdding(_link: FolderLink) {}
