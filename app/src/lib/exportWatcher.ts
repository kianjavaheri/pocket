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

export interface Root {
  path: string;
  since: number;
  active: boolean;
  error: string | null;
  capped: boolean;
  looked: boolean;
}
export const modeOf = (_r: Root): WatchMode => 'new';

export const useWatcher = create(() => ({
  roots: [] as Root[],
  uploadedCount: 0,
  files: [] as Entry[],
  folders: [] as Entry[],
  known: new Map() as Index,
  questions: [] as Question[],
  links: [] as FolderLink[],
}));

const none = 'Only in the desktop app.';
export async function startWatcher(_userId: string): Promise<void> {}
export function stopWatcher() {}
export const rootOf = (_path: string): string | undefined => undefined;
export const pickFolder = async (_title: string, _at?: string | null): Promise<string | null> => null;
export const fileThere = async (_path: string) => false;
export async function chooseWatchFolder(_instead?: string): Promise<void> {}
export function removeWatchFolder(_root: string) {}
export async function setWatchMode(_root: string, _mode: WatchMode): Promise<void> {}
export async function askAboutExisting(_root: string, _always?: boolean): Promise<void> {}
/** Files Pocket itself saved: they aren't new exports. */
export async function markSaved(_path: string, _track: string | null): Promise<void> {}
export async function putFile(_dir: string, _name: string, _bytes: Uint8Array, _track: string, _date: number): Promise<string> {
  throw new Error(none);
}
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
