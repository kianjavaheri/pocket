// iPhone: there are no watched folders (see folderSongs.web.ts). The same names, doing nothing.
import type { Track } from '@shared/types';
import { create } from 'zustand';

export const useFolderSongs = create(() => ({ auto: false, to: null as string | null, seen: [] as string[], chosen: null as string | null, saving: [] as string[], asking: [] as string[] }));
export const missingSongs = (_tracks: Track[], _at: unknown): Track[] => [];
export const fileOfSong = (_t: Track): string | undefined => undefined;
export const useSongMissing = (_t: Track) => false;
export async function saveToFolder(_ids: string[], _dir: string, _quiet?: boolean): Promise<void> {}
export const targetOf = (_roots: unknown, _kept: unknown): string | null => null;
export const folderLabel = (path: string, _roots: unknown) => path;
export async function chooseSaveFolder(): Promise<string | null> {
  return null;
}
export function setAutoSave(_auto: boolean) {}
export function setAutoFolder(_to: string | null) {}
export function leaveOut(_ids: string[]) {}
export function startFolderSongs(_userId: string) {}
export function stopFolderSongs() {}
