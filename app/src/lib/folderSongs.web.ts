// Desktop app: songs that are in Pocket but have no file in the watched folders (added on the phone, or on
// another computer), and putting them there: by hand, or by itself for every song that's new.
import type { Track } from '@shared/types';
import { useEffect } from 'react';
import { create } from 'zustand';

import { trackById, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { useUploads } from '@/stores/uploads';
import { isDesktop } from './desktop';
import { isInside, nameOf, rootNames } from './exportFiles';
import { type Entry, fileThere, pickFolder, putFile, showInFinder, useWatcher } from './exportWatcher';
import { isLocalId } from './localLibrary';

interface Kept {
  /** New songs go in a folder by themselves. */
  auto: boolean;
  /** Which one. Null: the only one there is, or ask when there are several. */
  to: string | null;
  /** Songs that were there when it was turned on, or that have been dealt with. */
  seen: string[];
  /** Where songs saved by hand go, once that was chosen. Any folder on this computer. */
  chosen: string | null;
  /** Files of songs that were saved outside the watched folders, by song. */
  outside: Record<string, string>;
}
interface FolderSongs extends Kept {
  /** Being saved right now. */
  saving: string[];
  /** New songs, waiting for an answer to which folder. */
  asking: string[];
}

const off: FolderSongs = { auto: false, to: null, seen: [], chosen: null, outside: {}, saving: [], asking: [] };
export const useFolderSongs = create<FolderSongs>(() => off);

let owner = '';
const keyOf = () => `pocket.folder.songs.${owner}`;
function keep(patch: Partial<Kept>) {
  useFolderSongs.setState(patch);
  const { auto, to, seen, chosen, outside } = useFolderSongs.getState();
  try {
    localStorage.setItem(keyOf(), JSON.stringify({ auto, to, seen, chosen, outside }));
  } catch {
    // Full: it still counts until Pocket closes.
  }
}

// ---------------------------------------------------------------- which songs

type Where = Pick<ReturnType<typeof useWatcher.getState>, 'files' | 'known'>;
const sameFile = (name: string, size: number) => `${size}:${name.toLowerCase()}`;

/** Where each song's file is. */
function placesOf({ files, known }: Where) {
  const byTrack = new Map<string, string>();
  for (const [p, k] of known) if (k.track && !k.gone && (!k.copy || !byTrack.has(k.track))) byTrack.set(k.track, p);
  // Not looked up yet, or it was split off from another song: the same name and size is the same file.
  const byFile = new Map(files.map((f: Entry) => [sameFile(nameOf(f.path), f.size), f.path]));
  return (t: Track) => byTrack.get(t.id) ?? (t.currentVersion ? byFile.get(sameFile(t.currentVersion.filename, t.currentVersion.sizeBytes)) : undefined);
}

/** Songs in the cloud without a file in the folders, newest first. (Stems come along when you ask for them.) */
export function missingSongs(tracks: Track[], at: Where): Track[] {
  const placeOf = placesOf(at);
  return tracks.filter((t) => t.currentVersion && !t.parentId && !isLocalId(t.id) && !placeOf(t)).sort((a, b) => b.createdAt - a.createdAt);
}

/** The file of a song in the folders. */
export const fileOfSong = (t: Track): string | undefined => (isDesktop ? (placesOf(useWatcher.getState())(t) ?? useFolderSongs.getState().outside[t.id]) : undefined);

/** For a button on the song's page. */
export function useSongMissing(t: Track) {
  const missing = useWatcher((s) => isDesktop && s.roots.some((r) => r.looked) && missingSongs([t], s).length > 0);
  const saved = useFolderSongs((s) => s.outside[t.id]);
  // Nobody watches there: it may have been deleted since.
  useEffect(() => {
    if (saved) void fileThere(saved).then((there) => there || forget(t.id));
  }, [saved, t.id]);
  return missing && !saved;
}
function forget(id: string) {
  const { [id]: _gone, ...outside } = useFolderSongs.getState().outside;
  keep({ outside });
}

// ---------------------------------------------------------------- where to

type Roots = ReturnType<typeof useWatcher.getState>['roots'];
const watched = (dir: string, roots: Roots) => roots.find((r) => r.path === dir || isInside(dir, r.path));

/** Where "Save to …" puts a song: the folder that was chosen for it, else the one new songs go to, else the first that's watched. */
export function targetOf(roots: Roots, { chosen, to }: Pick<Kept, 'chosen' | 'to'>): string | null {
  // (Not one on a disk that's unplugged.)
  if (chosen && watched(chosen, roots)?.active !== false) return chosen;
  const active = roots.filter((r) => r.active);
  return (active.find((r) => r.path === to) ?? active[0])?.path ?? null;
}
export const folderLabel = (path: string, roots: Roots) => rootNames(roots).get(path) ?? nameOf(path);

/** In Finder or Explorer. Resolves with the folder, or null when it was closed again. */
export async function chooseSaveFolder(): Promise<string | null> {
  const { roots } = useWatcher.getState();
  const dir = await pickFolder('Choose where songs are saved', targetOf(roots, useFolderSongs.getState()));
  if (!dir) return null;
  keep({ chosen: dir });
  if (!watched(dir, roots)) ui.toast(`Songs you save go to “${nameOf(dir)}” now. It isn’t a watched folder, so exports in it don’t upload by themselves.`);
  return dir;
}

// ---------------------------------------------------------------- saving

const folderName = (path: string) => folderLabel(path, useWatcher.getState().roots);

let line: Promise<unknown> = Promise.resolve();

/** Songs' files, exactly as they were exported, one after another. `quiet`: it wasn't asked for just now. */
export function saveToFolder(ids: string[], dir: string, quiet = false): Promise<void> {
  const now = ids.filter((id) => !useFolderSongs.getState().saving.includes(id));
  if (!now.length) return Promise.resolve();
  useFolderSongs.setState((s) => ({ saving: [...s.saving, ...now], asking: s.asking.filter((id) => !now.includes(id)) }));
  if (now.length > 1) ui.toast(`Saving ${now.length} songs to ${folderName(dir)}…`);
  const job = line.then(() => save(now, dir, quiet));
  line = job.catch(() => {});
  return job;
}

async function save(ids: string[], dir: string, quiet: boolean) {
  const whose = owner;
  const done: { track: Track; path: string }[] = [];
  let problem = '';
  for (const id of ids) {
    try {
      await useLibrary.getState().ensureFresh(); // signed URLs expire
      const track = trackById(id);
      const v = track?.currentVersion;
      if (whose !== owner) return;
      if (track && v && !placesOf(useWatcher.getState())(track)) {
        const res = await fetch(v.url);
        const bytes = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
        if (bytes?.length !== v.sizeBytes) throw new Error(`“${track.title}” didn’t download.`);
        if (whose !== owner) return;
        const path = await putFile(dir, v.filename.replace(/[/\\:*?"<>|]/g, '_'), bytes, id, v.createdAt);
        if (!watched(path, useWatcher.getState().roots)) keep({ outside: { ...useFolderSongs.getState().outside, [id]: path } });
        done.push({ track, path });
      }
      keep({ seen: withSeen([id]) });
    } catch (e) {
      problem = (e as Error).message || 'Something went wrong.';
      failedAt.set(id, Date.now());
      console.warn('save to folder', e);
    } finally {
      useFolderSongs.setState((s) => ({ saving: s.saving.filter((x) => x !== id) }));
    }
  }
  const [first] = done;
  if (problem && !quiet) ui.toast(done.length ? `Saved ${done.length} of ${ids.length}. ${problem}` : `Couldn’t save ${ids.length === 1 ? 'it' : 'them'}. ${problem}`);
  else if (first) ui.toast(done.length === 1 ? `Saved “${first.track.title}” to ${folderName(dir)}` : `Saved ${done.length} songs to ${folderName(dir)}`, { label: 'Show', onPress: () => void showInFinder(done.length === 1 ? first.path : dir), brief: true });
}

// ---------------------------------------------------------------- by itself

/** Didn't work: not again right away. */
const failedAt = new Map<string, number>();
const withSeen = (ids: string[]) => [...new Set([...useFolderSongs.getState().seen, ...ids])];

export function setAutoSave(auto: boolean) {
  // Only what comes in from now on. What's there already has a window of its own.
  keep({ auto, seen: auto ? useLibrary.getState().tracks.map((t) => t.id) : [] });
  useFolderSongs.setState({ asking: [] });
}
export function setAutoFolder(to: string | null) {
  keep({ to });
  consider();
}
/** "Don't save them". */
export function leaveOut(ids: string[]) {
  keep({ seen: withSeen(ids) });
  useFolderSongs.setState((s) => ({ asking: s.asking.filter((id) => !ids.includes(id)) }));
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** After things have settled: a file that's just being uploaded from a folder isn't its song's yet. */
function consider(ms = 2500) {
  clearTimeout(timer);
  if (owner && useFolderSongs.getState().auto) timer = setTimeout(look, ms);
}

function look() {
  const { roots } = useWatcher.getState();
  const { tracks, lastSync } = useLibrary.getState();
  const { seen, saving, asking, to } = useFolderSongs.getState();
  const busy = useUploads.getState().items.some((i) => i.status !== 'done' && i.status !== 'error');
  if (!owner || !lastSync || busy || !roots.some((r) => r.looked) || roots.some((r) => r.active && !r.looked)) return;
  const old = new Set(seen);
  const fresh = tracks.filter((t) => !old.has(t.id) && !isLocalId(t.id));
  if (!fresh.length) return;
  const missing = new Set(missingSongs(fresh, useWatcher.getState()).map((t) => t.id));
  // One whose file was here and went away was deleted here.
  for (const k of useWatcher.getState().known.values()) if (k.track) missing.delete(k.track);
  const here = fresh.filter((t) => !missing.has(t.id) && t.currentVersion).map((t) => t.id);
  if (here.length) keep({ seen: withSeen(here) });

  const now = [...missing].filter((id) => !saving.includes(id) && Date.now() - (failedAt.get(id) ?? 0) > 60_000);
  const dir = to && roots.some((r) => r.path === to) ? to : roots.length === 1 ? roots[0]!.path : null;
  if (dir) {
    // (One that's unplugged gets them when it's back.)
    if (now.length && roots.find((r) => r.path === dir)!.active) void saveToFolder(now, dir, true);
  } else if (now.some((id) => !asking.includes(id))) useFolderSongs.setState({ asking: now });
}

export function startFolderSongs(userId: string) {
  if (!isDesktop) return;
  owner = userId;
  let kept: Partial<Kept> = {};
  try {
    kept = JSON.parse(localStorage.getItem(keyOf()) ?? '{}');
  } catch {
    // Not readable: as if it was never set.
  }
  useFolderSongs.setState({ ...off, ...kept });
  consider();
}
export function stopFolderSongs() {
  clearTimeout(timer);
  owner = '';
  failedAt.clear();
  useFolderSongs.setState(off);
}

if (isDesktop) {
  window.addEventListener('online', () => consider());
  useLibrary.subscribe((s, was) => {
    if (s.tracks !== was.tracks || s.lastSync !== was.lastSync) consider();
  });
  useWatcher.subscribe((s, was) => {
    if (s.roots !== was.roots) consider();
  });
  useUploads.subscribe((s) => {
    if (!owner || !useFolderSongs.getState().auto) return;
    // Dropped into Pocket here: the file is on this computer already, wherever its owner keeps it.
    const mine = s.items.flatMap((i) => (i.status === 'done' && i.trackId && !i.local && !i.id.startsWith('move-') && !i.key?.startsWith('editor-export:') ? [i.trackId] : []));
    if (mine.some((id) => !useFolderSongs.getState().seen.includes(id))) keep({ seen: withSeen(mine) });
    consider();
  });
}
