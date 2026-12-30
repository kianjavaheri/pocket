// Desktop app: the export folders (e.g. FL Studio's render folder) and the folders inside them. New and
// re-rendered songs upload by themselves; files that move, are copied or disappear keep their songs.
// The rules are in exportFiles.ts. The Files page shows and changes what's in here.
import { titleFromFilename, titleKey, type Collection, type Track } from '@shared/types';
import { crc32 } from '@shared/zip';
import { create } from 'zustand';

import { findTrack, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { isAudioFile, useUploads } from '@/stores/uploads';
import { api } from './api';
import { isDesktop } from './desktop';
import { type FolderLink, freeName, type Index, inFolder, joinPath, isInside, dirOf, type Known, linkWants, nameOf, pathAfter, placeFor, type Question, rootNames, whatChanged } from './exportFiles';
import { mapOf } from './folderMap';
import { isLocalId } from './localLibrary';
import type { UploadSource } from './source';
import { analyzeFile } from './source.web';

/** Whose folders they are: each account on this computer has its own (their uploads must never mix). */
let owner = '';
const FOLDERS = 'pocket.watch.folders';
/** From when there was one folder: which, and its `since`. */
const FOLDER = 'pocket.watch.folder';
const SINCE = 'pocket.watch.since';
/** From before folders inside were looked at: path → "size:mtime" of what was uploaded. */
const SEEN = 'pocket.watch.seen';
const INDEX = 'pocket.files.index';
const MEMORY = 'pocket.files.memory';
const keyOf = (name: string) => `${name}.${owner}`;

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

/** A file or folder as the desktop shell lists it. */
export interface Entry {
  path: string;
  size: number;
  mtime: number;
}

/** A watched folder. */
export interface Root {
  path: string;
  /** When "only new exports" was chosen; 0 = everything in the folder. */
  since: number;
  active: boolean;
  error: string | null;
  /** There's more in it than Pocket looks at. */
  capped: boolean;
  /** Looked at least once. */
  looked: boolean;
}
export const modeOf = (r: Root): WatchMode => (r.since === 0 ? 'all' : 'new');

interface WatcherState {
  /** None is inside another. */
  roots: Root[];
  uploadedCount: number;
  /** What's in all of them, at the last look. */
  files: Entry[];
  folders: Entry[];
  /** What's known about each file, by path. */
  known: Index;
  questions: Question[];
  /** Folders that add their songs to a collection. */
  links: FolderLink[];
}

const nothing = { uploadedCount: 0, files: [], folders: [] };

export const useWatcher = create<WatcherState>(() => ({
  roots: [], // read in startWatcher, once it's known who's signed in
  ...nothing,
  known: new Map(),
  questions: [],
  links: [],
}));

// ---------------------------------------------------------------- what's kept

interface Memory {
  /** The folders whose files were gone through once, to tell what was there before. */
  bases: string[];
  /** Folders that aren't watched any more, with what was known: one can come back, also in another place. */
  past: { path: string; files: Record<string, Known> }[];
  /** Files the owner said are versions of a song. */
  answers: Record<string, string>;
  links: FolderLink[];
  questions: Question[];
}

let index: Index = new Map();
let memory: Memory = { bases: [], past: [], answers: {}, links: [], questions: [] };

const read = <T,>(name: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(keyOf(name)) ?? 'null');
  } catch {
    return null;
  }
};

const roots = () => useWatcher.getState().roots;
const paths = () => roots().map((r) => r.path);
/** The watched folder it's in. */
export const rootOf = (path: string) => roots().find((r) => isInside(path, r.path))?.path;
const patchRoot = (path: string, patch: Partial<Root>) => useWatcher.setState((s) => ({ roots: s.roots.map((r) => (r.path === path ? { ...r, ...patch } : r)) }));
const newRoot = (path: string, since: number): Root => ({ path, since, active: false, error: null, capped: false, looked: false });
const saveRoots = () => localStorage.setItem(keyOf(FOLDERS), JSON.stringify(roots().map(({ path, since }) => ({ path, since }))));

function loadRoots(): Root[] {
  const kept = read<{ path: string; since: number }[]>(FOLDERS);
  if (kept) return kept.map((r) => newRoot(r.path, r.since));
  const one = localStorage.getItem(keyOf(FOLDER));
  return one ? [newRoot(one, Number(localStorage.getItem(keyOf(SINCE)) ?? Date.now()))] : [];
}

function load() {
  const { base, bases = [], past = [], answers = {}, links = [], questions = [] } = read<Partial<Memory> & { base?: string | null }>(MEMORY) ?? {};
  memory = { bases, past, answers, links, questions };
  const kept = read<Record<string, Known>>(INDEX);
  index = new Map(Object.entries(kept ?? {}));
  if (!kept) for (const [path, sig] of Object.entries(read<Record<string, string>>(SEEN) ?? {})) index.set(path, { sig });
  // From when there was one folder.
  if (base && paths().includes(base)) memory.bases = [base];
  else if (base) putAside(base);
  for (const p of index.keys()) if (!rootOf(p)) index.delete(p);
  saveRoots();
  localStorage.removeItem(keyOf(FOLDER));
  localStorage.removeItem(keyOf(SINCE));
}

/** What's known about a folder that isn't watched any more. */
function putAside(root: string) {
  const files: Record<string, Known> = {};
  for (const [p, k] of index) {
    if (!isInside(p, root)) continue;
    files[p] = k;
    index.delete(p);
  }
  memory.bases = memory.bases.filter((b) => b !== root);
  if (Object.keys(files).length) memory.past = [{ path: root, files }, ...memory.past.filter((x) => x.path !== root)].slice(0, 3);
}

let saving: ReturnType<typeof setTimeout> | undefined;
/** Shows and keeps what changed. A long list of uploads doesn't write everything after each one. */
function changed() {
  useWatcher.setState({ known: new Map(index), questions: memory.questions, links: memory.links });
  saving ??= setTimeout(saveNow, 400);
  tellSoon();
}

/** The phone can look through these folders (stores/folders.ts): tell it when they look different. */
const TOLD = 'pocket.files.told';
let telling: ReturnType<typeof setTimeout> | undefined;
function tellSoon() {
  clearTimeout(telling);
  telling = setTimeout(() => void tell(), 6000);
}
async function tell() {
  const mine = session;
  const list = roots();
  // With one of them away (a drive unplugged), what the others know of it is better than nothing.
  if (!owner || !useLibrary.getState().lastSync || list.some((r) => !r.looked || r.error)) return;
  const names = rootNames(list);
  const map = mapOf(list.map((r) => ({ path: r.path, name: names.get(r.path) ?? nameOf(r.path) })), audioIn(useWatcher.getState().files), (p) => {
    const k = index.get(p);
    return k?.track && !k.gone && !isLocalId(k.track) && exists(k.track) ? k.track : null;
  });
  const now = JSON.stringify(map);
  const sum = `${now.length}.${crc32(new TextEncoder().encode(now))}`;
  if (localStorage.getItem(keyOf(TOLD)) === sum || (!map.length && !localStorage.getItem(keyOf(TOLD)))) return;
  try {
    await api.tellFolders(map);
    if (mine === session) localStorage.setItem(keyOf(TOLD), sum);
  } catch {
    // Offline: with the next change.
  }
}
function saveNow() {
  clearTimeout(saving);
  saving = undefined;
  if (!owner) return;
  try {
    localStorage.setItem(keyOf(MEMORY), JSON.stringify(memory));
    localStorage.setItem(keyOf(INDEX), JSON.stringify(Object.fromEntries(index)));
    localStorage.removeItem(keyOf(SEEN));
  } catch {
    // Full: let go of files that aren't there any more, and try once more with the next change.
    for (const [p, k] of index) if (k.gone) index.delete(p);
    memory.past = [];
  }
}

const invoke = async <T,>(command: string, args: Record<string, unknown>): Promise<T> => (await import('@tauri-apps/api/core')).invoke<T>(command, args);
const messageOf = (e: unknown) => (typeof e === 'string' ? e : ((e as Error)?.message ?? 'Something went wrong.'));

const UNREACHABLE = 'Pocket can’t get to this folder. Was it moved, or is its drive unplugged?';
const NOT_ALLOWED = 'Your computer doesn’t let Pocket look in this folder. On a Mac, allow it in System Settings, Privacy & Security, Files and Folders.';
const whyNot = (e: unknown) => (/not permitted|denied/i.test(messageOf(e)) ? NOT_ALLOWED : UNREACHABLE);

// ---------------------------------------------------------------- files

interface AudioFile {
  path: string;
  name: string;
  size: number;
  mtime: number;
  sig: string;
}

const mimeOf = (name: string) => {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', ogg: 'audio/ogg' } as Record<string, string>)[ext] ?? 'audio/wav';
};
const asAudio = (e: Entry): AudioFile => ({ path: e.path, name: nameOf(e.path), size: e.size, mtime: e.mtime, sig: `${e.size}:${e.mtime}` });
const audioIn = (files: Entry[]) => files.filter((f) => isAudioFile(nameOf(f.path))).map(asAudio);

async function statFile(path: string): Promise<AudioFile> {
  const fs = await import('@tauri-apps/plugin-fs');
  const s = await fs.stat(path);
  return asAudio({ path, size: s.size, mtime: s.mtime?.getTime() ?? 0 });
}

/** Queued or on their way. Their path follows when they're moved. */
const live = new Set<AudioFile>();
/** Being checked with the server right now. */
const checking = new Set<string>();
/** Cancelled by hand: not picked up again by itself until the next launch. By sig, so moving one doesn't matter. */
const dismissed = new Set<string>();
/** Didn't work: tried again when there's a reason to think it would. */
const failed = new Set<string>();
/** Files whose WAV header looked unfinished once. A second look at the same file takes it as it is. */
const lookedUnfinished = new Set<string>();

const isLive = (f: AudioFile) => {
  for (const l of live) if (l.path === f.path && l.sig === f.sig) return true;
  return false;
};
const isPending = (f: AudioFile) =>
  (index.get(f.path)?.sig !== f.sig || !!index.get(f.path)?.gone) && !checking.has(f.path) && !dismissed.has(f.sig) && !failed.has(f.sig) && !isLive(f);

/** Songs and stems that can get versions from here: in the cloud, or only on this device. */
const songs = () => {
  const { tracks, stems } = useLibrary.getState();
  return [...tracks, ...stems];
};
const exists = (id: string | null | undefined): id is string => !!id && !!findTrack(useLibrary.getState(), id);

/** The library as the server has it: without it a song's next version would look like a new song. */
async function libraryReady() {
  for (let i = 0; i < 60; i++) {
    const { loaded, lastSync } = useLibrary.getState();
    if (loaded && (lastSync || i >= 20)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

// ---------------------------------------------------------------- looking

/** Goes up when the account changes: answers for the one before are dropped. */
let session = 0;
/** By folder: stops watching it. */
const unwatch = new Map<string, () => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let line: Promise<unknown> = Promise.resolve();
/** Looking and changing files take turns, so a file being moved never looks deleted. */
const inTurn = <T,>(job: () => Promise<T>): Promise<T> => {
  const p = line.then(job);
  line = p.catch(() => {});
  return p;
};

function lookSoon(ms = 1200) {
  clearTimeout(timer);
  timer = setTimeout(() => void sync(), ms);
}

/** How long each new file has stayed the same: a render is only done when it stops changing. */
const looks = new Map<string, { sig: string; still: number; at: number; n: number }>();
const missingSince = new Map<string, number>();

interface Scan {
  root: string;
  files: Entry[];
  folders: Entry[];
  capped: boolean;
}

/** Look at the folders, sort out what moved or went away, and upload what's new. */
async function sync(launch = false): Promise<void> {
  const mine = session;
  if (!owner || !roots().some((r) => r.active)) return;
  const first = await inTurn(async () => {
    const looked = await Promise.all(
      roots().filter((r) => r.active).map(async ({ path: root }): Promise<Scan | null> => {
        try {
          return { root, ...(await invoke<Omit<Scan, 'root'>>('scan_folder', { root })) };
        } catch (e) {
          // One that's away (a drive unplugged) doesn't stop the others.
          if (mine === session) unreachable(root, e);
          return null;
        }
      }),
    );
    if (mine !== session) return null;
    // (One can have been taken off the list meanwhile.)
    const scans = looked.filter((s): s is Scan => !!s && roots().some((r) => r.path === s.root && r.active));
    const fresh = scans.filter((s) => !memory.bases.includes(s.root));
    for (const s of fresh) recall(s.root, audioIn(s.files));
    reconcile(scans);
    for (const s of fresh) startFrom(s.root, audioIn(s.files));
    const files = scans.flatMap((s) => s.files);
    useWatcher.setState((st) => ({
      files,
      folders: scans.flatMap((s) => s.folders),
      roots: st.roots.map((r) => {
        const s = scans.find((x) => x.root === r.path);
        return s ? { ...r, capped: s.capped, looked: true } : r;
      }),
    }));
    changed();
    return fresh.map((s) => s.root);
  });
  if (mine !== session || !first) return;
  void findSongs(first).then(() => fillCollections());
  await settle(launch);
}

function unreachable(root: string, e: unknown) {
  console.warn('export folder', e);
  endWatch(root);
  patchRoot(root, { error: whyNot(e) });
}

/** A folder that's new here may be one from before, in the same place or (moved, or another drive letter) in another. */
function recall(root: string, files: AudioFile[]) {
  const here = new Set(files.map((f) => f.path));
  memory.past = memory.past.filter((was) => {
    if (was.path === root || isInside(was.path, root) || isInside(root, was.path)) {
      // What went away while nobody looked isn't asked about, but its song is still known.
      for (const [p, k] of Object.entries(was.files)) if (isInside(p, root) && !index.has(p)) index.set(p, here.has(p) ? k : { ...k, gone: true });
      return isInside(root, was.path);
    }
    let same = 0;
    for (const f of files) {
      const k = was.files[pathAfter(f.path, root, was.path)];
      if (k?.sig !== f.sig || index.has(f.path)) continue;
      index.set(f.path, { ...k });
      same++;
    }
    if (!same) return true;
    memory.links = memory.links.map((l) => ({ ...l, path: pathAfter(l.path, was.path, root), waiting: l.waiting.map((p) => pathAfter(p, was.path, root)) }));
    memory.answers = Object.fromEntries(Object.entries(memory.answers).map(([p, t]) => [pathAfter(p, was.path, root), t]));
    return false;
  });
}

/** The first time: what's there already isn't a new export. */
function startFrom(root: string, files: AudioFile[]) {
  const since = roots().find((r) => r.path === root)!.since;
  for (const f of files) {
    // Exported while Pocket was closed. (Folders inside weren't looked at before: that's asked about.)
    if (index.has(f.path) || (dirOf(f.path) === root && f.mtime > since)) continue;
    index.set(f.path, { sig: f.sig, skip: true });
  }
  memory.bases = [...memory.bases, root];
}

function reconcile(scans: Scan[]) {
  const files = audioIn(scans.flatMap((s) => s.files));
  // With a part of a folder unread, a file that isn't in the list may well be there.
  const partly = scans.filter((s) => s.capped).map((s) => s.root);
  const here = new Set(files.map((f) => f.path));
  for (const f of live) {
    if (here.has(f.path)) continue;
    const now = files.find((x) => x.sig === f.sig && !index.has(x.path) && !isLive(x));
    if (now) f.path = now.path;
  }
  const { moves, copies, missing, back } = whatChanged(scans.map((s) => s.root), files, index);
  for (const [from, to] of moves) applyMove(from, to);
  for (const [path, of] of copies) index.set(path, { ...index.get(of)!, ...(index.get(of)!.track ? { copy: true as const } : {}) });
  for (const p of back) delete index.get(p)!.gone;

  const now = Date.now();
  const found = new Set([...moves.flat(), ...back]);
  for (const p of missingSince.keys()) if (here.has(p) || found.has(p)) missingSince.delete(p);
  const lost: { path: string; track: string }[] = [];
  for (const p of missing) {
    if (partly.some((r) => isInside(p, r))) continue;
    // Saving over a file, or moving it to another disk and back, takes it away for a moment.
    const since = missingSince.get(p) ?? now;
    missingSince.set(p, since);
    if (now - since < 5000) {
      lookSoon(5200);
      continue;
    }
    missingSince.delete(p);
    const k = index.get(p)!;
    k.gone = true;
    if (exists(k.track) && !fileOf(k.track)) lost.push({ path: p, track: k.track });
  }
  // The only file left of a song isn't a copy of anything.
  for (const [, k] of index) if (k.copy && ![...index.values()].some((o) => o.track === k.track && !o.copy && !o.gone)) delete k.copy;

  let questions = memory.questions.flatMap((q): Question[] => {
    if (q.kind === 'version') return exists(q.track) || !useLibrary.getState().lastSync ? [q] : [];
    if (q.kind !== 'deleted') return [q];
    const still = q.files.filter((f) => !fileOf(f.track));
    return still.length ? [{ kind: 'deleted', files: still }] : [];
  });
  if (lost.length) {
    const before = questions.find((q) => q.kind === 'deleted');
    questions = [...questions.filter((q) => q !== before), { kind: 'deleted', files: [...(before?.files ?? []), ...lost] }];
  }
  memory.questions = questions;
}

/** A file in the folders that this song came from. */
const fileOf = (track: string) => [...index].find(([, k]) => k.track === track && !k.gone)?.[0];

/** A file, or a folder with everything in it, is somewhere else now. */
function applyMove(from: string, to: string) {
  const inMoved = (p: string) => pathAfter(p, from, to);
  for (const [p, k] of [...index]) {
    const now = inMoved(p);
    if (now === p) continue;
    index.delete(p);
    const { gone: _, ...rest } = k;
    index.set(now, p === from ? rest : k);
  }
  for (const f of live) f.path = inMoved(f.path);
  memory.links = memory.links.map((l) => ({ ...l, path: inMoved(l.path), waiting: l.waiting.map(inMoved) }));
  // An answer is about what's exported there, so it only follows its folder.
  memory.answers = Object.fromEntries(Object.entries(memory.answers).map(([p, t]) => [p === from ? p : inMoved(p), t]));
  memory.questions = memory.questions.map((q) => (q.kind === 'version' ? { ...q, path: inMoved(q.path) } : q));
}

/** Upload the new files that stopped changing. */
async function settle(launch: boolean) {
  const mine = session;
  const now = Date.now();
  const ready: AudioFile[] = [];
  const waiting = new Set<string>();
  for (const f of audioIn(useWatcher.getState().files)) {
    if (!isPending(f)) continue;
    // From while Pocket was closed: finished long ago.
    if (launch && f.size > 0 && now - f.mtime > 15_000) {
      ready.push(f);
      continue;
    }
    const l = looks.get(f.path) ?? { sig: '', still: 0, at: 0, n: 0 };
    if (now - l.at >= 1000) looks.set(f.path, { sig: f.sig, still: l.sig === f.sig && f.size > 0 ? l.still + 1 : 0, at: now, n: l.n + 1 });
    const { still, n } = looks.get(f.path)!;
    // A heavy render can pause for a moment, so "stopped changing" takes a few looks.
    if (still >= 2) ready.push(f);
    else if (n < 400) waiting.add(f.path);
  }
  for (const p of looks.keys()) if (!waiting.has(p)) looks.delete(p);
  if (waiting.size) lookSoon(1500);
  if (!ready.length) return;
  for (const f of ready) checking.add(f.path);
  let fresh: AudioFile[] = [];
  try {
    fresh = await notInPocket(ready);
  } finally {
    for (const f of ready) checking.delete(f.path);
  }
  if (mine !== session) return;
  if (ready.length === 1 && !fresh.length && !launch) ui.toast(`${ready[0]!.name} is already in Pocket`);
  // Moved or rendered again meanwhile: the next look has it.
  const there = new Set(audioIn(useWatcher.getState().files).map((f) => `${f.path}|${f.sig}`));
  enqueueAll(fresh.filter((f) => there.has(`${f.path}|${f.sig}`) && isPending(f)));
  void fillCollections();
}

// ---------------------------------------------------------------- which song a file is

/** The song a file is most likely from, going by the library (servers from before 2026-12-28 don't say). */
function songLike(f: AudioFile): string | null {
  const all = songs();
  const same = all.find((t) => t.currentVersion?.sizeBytes === f.size && t.currentVersion.filename.toLowerCase() === f.name.toLowerCase());
  if (same) return same.id;
  const key = titleKey(titleFromFilename(f.name));
  const named = all.filter((t) => titleKey(t.title) === key || (t.currentVersion && titleKey(titleFromFilename(t.currentVersion.filename)) === key));
  return named.length === 1 ? named[0]!.id : null;
}

/** The server goes by name, size and date. The same name in another folder can be another song of the same length: look inside. */
async function isThatSong(f: AudioFile, track: string): Promise<{ copy: boolean } | null> {
  const reachable = roots().filter((r) => r.active).map((r) => r.path);
  const others = [...index].filter(([p, k]) => reachable.some((r) => isInside(p, r)) && k.track === track && !k.gone && p !== f.path && k.sig.startsWith(`${f.size}:`) && nameOf(p).toLowerCase() === f.name.toLowerCase());
  for (const [p] of others) if (await invoke<boolean>('same_files', { roots: paths(), a: f.path, b: p }).catch(() => false)) return { copy: true };
  return others.length ? null : { copy: false };
}

/** Files that aren't in Pocket yet. The ones that are (dragged in, or from another computer) get their song. */
async function notInPocket(files: AudioFile[]): Promise<AudioFile[]> {
  const mine = session;
  const found = new Set<AudioFile>();
  await libraryReady();
  for (let i = 0; i < files.length; i += 2000) {
    const batch = files.slice(i, i + 2000);
    try {
      const { existing, tracks } = await api.checkUploads({ files: batch.map((f) => ({ filename: f.name, sizeBytes: f.size, modifiedAt: f.mtime || undefined })) });
      for (const [n, j] of existing.entries()) {
        const f = batch[j]!;
        const track = tracks?.[n] ?? songLike(f);
        const that = track ? await isThatSong(f, track) : { copy: false };
        if (mine !== session) return [];
        if (!that) continue;
        found.add(f);
        index.set(f.path, { sig: f.sig, track, ...(that.copy ? { copy: true as const } : {}) });
      }
    } catch {
      // Offline: upload anyway; the server still drops exact duplicates.
      if (mine !== session) return [];
    }
  }
  changed();
  return files.filter((f) => !found.has(f));
}

/** After an update or choosing a folder: find the songs of files that were there already. `first`: folders looked at for the first time. */
async function findSongs(first: string[]) {
  const mine = session;
  const unknown = audioIn(useWatcher.getState().files).filter((f) => index.get(f.path)?.sig === f.sig && index.get(f.path)!.track === undefined);
  if (unknown.length) {
    // Uploaded from here comes first: those are certain.
    unknown.sort((a, b) => Number(!!index.get(a.path)!.skip) - Number(!!index.get(b.path)!.skip));
    const rest = await notInPocket(unknown);
    if (mine !== session) return;
    for (const f of rest) {
      const k = index.get(f.path);
      if (k?.sig === f.sig && k.track === undefined) index.set(f.path, { ...k, track: k.skip ? null : songLike(f) });
    }
    changed();
  }
  const asked = first.filter((r) => !chosen.has(r));
  const inside = outside().filter((f) => asked.some((r) => isInside(f.path, r) && dirOf(f.path) !== r));
  if (inside.length) ask({ kind: 'subfolders', songs: inside.length, folders: new Set(inside.map((f) => dirOf(f.path))).size });
}

function ask(q: Question) {
  memory.questions = [...memory.questions.filter((x) => (q.kind === 'version' ? !(x.kind === 'version' && x.path === q.path) : x.kind !== q.kind)), q];
  changed();
}

/** Done with a question. */
export function answered(q: Question) {
  const same = JSON.stringify(q);
  memory.questions = memory.questions.filter((x) => JSON.stringify(x) !== same);
  changed();
}

/** One song became a version of another: so do its files, and what's exported there next. */
export function trackMerged(from: string, to: string) {
  if (!isDesktop || !owner) return;
  for (const [p, k] of index) {
    if (k.track !== from) continue;
    k.track = to;
    if (!k.copy) memory.answers[p] = to;
  }
  for (const l of memory.links) if (l.added.includes(from)) l.added.push(to);
  memory.questions = memory.questions.flatMap((q): Question[] => (q.kind !== 'version' ? [q] : q.track === from ? [] : [{ ...q, like: [...new Set(q.like.map((id) => (id === from ? to : id)))] }]));
  changed();
}

// ---------------------------------------------------------------- uploading

/** A WAV says how long it is at the start; renderers fill that in (or correct it) when they finish. */
function unfinishedWav(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF') return false;
  const says = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  return says === 0 || (says !== 0xffffffff && says + 8 > bytes.length + 1);
}

/** Reads the file only when its turn in the upload queue comes (a back catalog can be many GB). */
function fileSource(f: AudioFile, quiet: boolean): UploadSource {
  const mine = session;
  let file: Promise<File> | null = null;
  let changedMeanwhile = false;
  let like: string[] = [];
  const again = (why: string, ms = 0): never => {
    changedMeanwhile = true;
    setTimeout(() => lookSoon(), ms);
    throw Object.assign(new Error(why), { name: 'SourceChanged' });
  };
  const readFile = async () => {
    const fs = await import('@tauri-apps/plugin-fs');
    let bytes: Uint8Array<ArrayBuffer>;
    let now: AudioFile;
    try {
      bytes = await fs.readFile(f.path);
      now = await statFile(f.path);
    } catch {
      return again('This file was moved while it was waiting.');
    }
    const suspect = unfinishedWav(bytes) && !lookedUnfinished.has(f.sig);
    if (suspect) lookedUnfinished.add(f.sig);
    // Rendered again (or still being written) since it was queued: drop this one, the finished file goes instead.
    if (suspect || bytes.length !== f.size || now.sig !== f.sig) return again('This file changed while it was waiting.', suspect ? 5000 : 0);
    return new File([bytes], f.name, { type: mimeOf(f.name), lastModified: f.mtime });
  };
  const get = () => (file ??= readFile());
  live.add(f);
  return {
    key: f.path,
    prepare: async () => {
      live.add(f); // again, on a retry
      failed.delete(f.sig);
      changedMeanwhile = false;
      file = null;
      await get();
    },
    onDropped: (why) => {
      live.delete(f);
      file = null;
      if (why === 'cancelled') dismissed.add(f.sig);
      else if (!changedMeanwhile) failed.add(f.sig);
    },
    name: f.name,
    size: f.size,
    mime: mimeOf(f.name),
    exportedAt: f.mtime || undefined,
    quiet,
    readChunk: async (start, end) => (await get()).slice(start, end),
    analyze: async () => analyzeFile(await get()),
    place: async () => {
      await libraryReady();
      const place = placeFor(f.path, rootOf(f.path) ?? '', index, songs(), memory.answers);
      like = place.as === 'apart' ? place.like : [];
      return place.as === 'version' ? { trackId: place.track } : place.as === 'apart' ? { newSong: titleFromFilename(f.name) } : {};
    },
    onUploaded: (track) => {
      live.delete(f);
      file = null; // the list keeps finished uploads for a moment; don't hold a whole WAV with them
      if (mine !== session || !rootOf(f.path)) return;
      index.set(f.path, { sig: f.sig, track: track.id });
      if (like.length) ask({ kind: 'version', path: f.path, track: track.id, like });
      useWatcher.setState((st) => ({ uploadedCount: st.uploadedCount + 1 }));
      changed();
      void fillCollections();
    },
  };
}

/** Queue files oldest first, so versions of the same song arrive in render order. */
function enqueueAll(files: AudioFile[]) {
  const sorted = [...files].sort((a, b) => a.mtime - b.mtime);
  useUploads.getState().enqueue(sorted.map((f) => fileSource(f, sorted.length > 1)));
  if (sorted.length) ui.toast(sorted.length === 1 ? `Uploading ${sorted[0]!.name} from your export folder` : `Uploading ${sorted.length} files from your export folder`);
}

/** Files here that were never uploaded, and aren't about to be. */
const outside = (root?: string) => audioIn(useWatcher.getState().files).filter((f) => (!root || isInside(f.path, root)) && (!index.has(f.path) || index.get(f.path)!.skip) && !isLive(f));

/** Upload these now, whatever was chosen before. Resolves with how many weren't in Pocket. */
export async function uploadFiles(paths: string[]): Promise<number> {
  const want = new Set(paths);
  const files = audioIn(useWatcher.getState().files).filter((f) => want.has(f.path) && !isLive(f) && !(index.get(f.path)?.sig === f.sig && exists(index.get(f.path)!.track)));
  for (const f of files) {
    dismissed.delete(f.sig);
    failed.delete(f.sig);
    checking.add(f.path);
  }
  const mine = session;
  const fresh = await notInPocket(files).finally(() => files.forEach((f) => checking.delete(f.path)));
  if (mine !== session) return 0;
  // Not in the list of what's known until they're up: if Pocket closes first, they go the next time.
  for (const f of fresh) index.delete(f.path);
  changed();
  enqueueAll(fresh.filter((f) => !isLive(f)));
  return fresh.length;
}

// ---------------------------------------------------------------- folders that became collections

let filling: Promise<unknown> = Promise.resolve();
const fillCollections = () => (filling = filling.then(fill, fill));

async function fill() {
  const mine = session;
  if (!memory.links.length || !useLibrary.getState().lastSync) return;
  for (const link of [...memory.links]) {
    const c = useLibrary.getState().collections.find((x) => x.id === link.collection);
    if (!c) {
      memory.links = memory.links.filter((l) => l !== link);
      continue;
    }
    const wanted = [...index].flatMap(([p, k]) => (!k.gone && linkWants(link, p) && exists(k.track) && !findTrack(useLibrary.getState(), k.track)!.parentId ? [[p, k.track] as const] : []));
    const fresh = [...new Set(wanted.map(([, t]) => t))].filter((t) => !link.added.includes(t));
    if (fresh.length && !(await addTo(c, fresh))) continue;
    if (mine !== session) return;
    const now = memory.links.find((l) => l.collection === link.collection && l.path === link.path);
    if (!now) continue;
    const done = new Set(wanted.map(([p]) => p));
    now.added = [...now.added, ...fresh];
    now.waiting = now.waiting.filter((p) => !done.has(p) && !index.get(p)?.gone);
    if (!now.keep && !now.waiting.length) memory.links = memory.links.filter((l) => l !== now);
  }
  changed();
}

/** As many as a collection holds. */
const MOST_IN_COLLECTION = 500;

async function addTo(c: Collection, tracks: string[]): Promise<boolean> {
  const fresh = tracks.filter((t) => !c.trackIds.includes(t));
  if (!fresh.length) return true;
  try {
    useLibrary.getState().upsertCollection(await api.updateCollection(c.id, { trackIds: [...c.trackIds, ...fresh].slice(0, MOST_IN_COLLECTION) }));
    return true;
  } catch {
    return false; // tried again with the next change
  }
}

/** The folder's songs, in Pocket or not. `deep`: also in the folders inside it. */
export const songsIn = (folder: string, deep: boolean) => audioIn(useWatcher.getState().files).filter((f) => inFolder(f.path, folder, deep));

/** A collection with a folder's songs. What isn't in Pocket yet is uploaded, and joins when it's there. */
export async function folderToCollection(folder: string, name: string, deep: boolean, keep: boolean): Promise<Collection> {
  const files = songsIn(folder, deep).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  const have = files.flatMap((f) => {
    const k = index.get(f.path);
    const track = k?.sig === f.sig && exists(k.track) ? findTrack(useLibrary.getState(), k.track) : undefined;
    return track && !track.parentId ? [{ path: f.path, id: track.id }] : [];
  });
  const ids = [...new Set(have.map((h) => h.id))].slice(0, MOST_IN_COLLECTION);
  const known = new Set(have.map((h) => h.path));
  const c = await api.createCollection(name, ids);
  useLibrary.getState().upsertCollection(c);
  // (Stems stay with their song.)
  const rest = files.filter((f) => !known.has(f.path) && !(index.get(f.path)?.sig === f.sig && exists(index.get(f.path)!.track))).map((f) => f.path);
  memory.links = [...memory.links, { collection: c.id, path: folder, deep, keep, waiting: rest, added: ids }];
  changed();
  if (rest.length) await uploadFiles(rest);
  void fillCollections();
  return c;
}

// ---------------------------------------------------------------- changing files (the Files page)

/** One after another, stopping at the first that doesn't work. Resolves with the ones that did. */
export async function moveFiles(pairs: [from: string, to: string][]): Promise<{ done: [string, string][]; error: string | null }> {
  const done: [string, string][] = [];
  let error: string | null = null;
  await inTurn(async () => {
    for (const [from, to] of pairs) {
      try {
        await invoke('move_path', { roots: paths(), from, to });
        applyMove(from, to);
        done.push([from, to]);
      } catch (e) {
        error = messageOf(e);
        break;
      }
    }
  });
  changed();
  await sync();
  void fillCollections(); // into a folder that's a collection
  return { done, error };
}

/** Resolves with what went wrong, if something did. */
export async function makeFolder(path: string): Promise<string | null> {
  const error = await inTurn(() => invoke('make_folder', { roots: paths(), path })).then(() => null, messageOf);
  await sync();
  return error;
}

/** The songs whose only files are these. */
export function songsOnlyIn(paths: string[]): Track[] {
  const inside = (p: string) => paths.some((x) => p === x || isInside(p, x));
  const ids = new Set([...index].flatMap(([p, k]) => (!k.gone && k.track && inside(p) ? [k.track] : [])));
  for (const [p, k] of index) if (k.track && !k.gone && !inside(p)) ids.delete(k.track);
  return [...ids].flatMap((id) => findTrack(useLibrary.getState(), id) ?? []);
}

/** To the Trash. What happens to their songs has been asked already. Resolves with what went wrong. */
export async function trashFiles(items: string[]): Promise<string | null> {
  let error: string | null = null;
  await inTurn(async () => {
    try {
      await invoke('move_to_trash', { roots: paths(), paths: items });
      for (const [p, k] of index) if (items.some((x) => p === x || isInside(p, x))) k.gone = true;
      memory.links = memory.links.filter((l) => !items.some((x) => l.path === x || isInside(l.path, x)));
    } catch (e) {
      error = messageOf(e);
    }
  });
  changed();
  await sync();
  return error;
}

export const showInFinder = (path: string) => invoke('reveal', { roots: rootOf(path) || paths().includes(path) ? paths() : [dirOf(path)], path }).catch((e) => ui.toast(messageOf(e)));

/** The Files page opened, or "Try again": show what's there now. */
export const lookNow = () => (roots().every((r) => r.active) ? sync() : watchAll());

/** New songs in the folder don't go to its collection any more. */
export function stopAdding(link: FolderLink) {
  memory.links = memory.links.flatMap((l) => (l.collection !== link.collection || l.path !== link.path ? [l] : l.waiting.length ? [{ ...l, keep: false }] : []));
  changed();
}

// ---------------------------------------------------------------- starting, stopping, choosing

/** Folders that were just picked: what's in them is asked about right there (askAboutExisting). */
const chosen = new Set<string>();

export async function startWatcher(userId: string): Promise<void> {
  if (!isDesktop) return;
  forget();
  owner = userId;
  adoptOldSettings();
  useWatcher.setState({ ...nothing, roots: loadRoots() });
  load();
  useWatcher.setState({ known: new Map(index), questions: memory.questions, links: memory.links });
  installRecovery();
  await watchAll();
}

let recovering = false;
/** Back online, or back at the computer (a drive plugged in?): pick up what didn't work before. */
function installRecovery() {
  if (recovering) return;
  recovering = true;
  const again = () => {
    if (!owner) return;
    if (roots().some((r) => !r.active && r.error)) void watchAll();
    else if (failed.size) {
      failed.clear();
      void sync(true);
    }
  };
  window.addEventListener('online', again);
  window.addEventListener('focus', again);
  window.addEventListener('pagehide', saveNow);
}

/** The ones that aren't watched yet, or couldn't be. */
async function watchAll(): Promise<void> {
  await Promise.all(roots().filter((r) => !r.active).map((r) => watchRoot(r.path)));
  await sync(true);
}

async function watchRoot(root: string): Promise<void> {
  endWatch(root);
  const mine = session;
  const wanted = () => mine === session && roots().some((r) => r.path === root);
  try {
    const fs = await import('@tauri-apps/plugin-fs');
    const stop = await fs.watch(root, () => lookSoon(), { recursive: true, delayMs: 500 });
    if (!wanted() || unwatch.has(root)) return stop();
    unwatch.set(root, stop);
    patchRoot(root, { active: true, error: null });
  } catch (e) {
    if (wanted()) unreachable(root, e);
  }
}

/** Signed out: nothing from these folders may go to the next account. */
export function stopWatcher() {
  if (owner) saveNow();
  forget();
  owner = '';
  useWatcher.setState({ ...nothing, roots: [], known: new Map(), questions: [], links: [] });
}

function forget() {
  session++;
  for (const root of [...unwatch.keys()]) endWatch(root);
  clearTimeout(timer);
  clearTimeout(telling);
  clearTimeout(saving);
  saving = undefined;
  index = new Map();
  memory = { bases: [], past: [], answers: {}, links: [], questions: [] };
  for (const s of [live, checking, dismissed, failed, looks, missingSince, chosen]) s.clear();
}

function endWatch(root: string) {
  unwatch.get(root)?.();
  unwatch.delete(root);
  patchRoot(root, { active: false });
}

/** Switch between uploading only new exports and everything in the folder. */
export async function setWatchMode(root: string, mode: WatchMode): Promise<void> {
  patchRoot(root, { since: mode === 'all' ? 0 : Date.now() });
  saveRoots();
  const left = outside(root);
  if (mode === 'new') {
    for (const f of left) index.set(f.path, { ...index.get(f.path), sig: f.sig, skip: true });
    changed();
  } else if (!(await uploadFiles(left.map((f) => f.path)))) ui.toast('Everything in this folder is already in Pocket');
}

/**
 * What to upload: only new exports, or everything already in the folder too. After choosing a
 * folder it only asks when there's something to bring in; from settings it always opens.
 */
export async function askAboutExisting(root: string, always = false): Promise<void> {
  const r = roots().find((x) => x.path === root);
  const n = outside(root).length;
  if (!r || (!n && !always)) return;
  ui.actions({
    title: n ? `${n} song${n === 1 ? '' : 's'} in “${nameOf(root)}” ${n === 1 ? 'isn’t' : 'aren’t'} in Pocket` : `Upload from “${nameOf(root)}”`,
    subtitle: 'New exports upload either way.',
    actions: [
      { label: 'Only new exports', selected: modeOf(r) === 'new', onPress: () => void setWatchMode(root, 'new') },
      { label: n ? `Upload all ${n} too` : 'Everything in the folder', selected: modeOf(r) === 'all', onPress: () => void setWatchMode(root, 'all') },
    ],
  });
}

/** Another folder to watch. `instead`: of this one, when it was moved. */
export async function pickFolder(title: string, at?: string | null): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false, title, ...(at ? { defaultPath: at } : {}) });
  return typeof dir === 'string' ? dir : null;
}
/** Not being able to tell counts as there. */
export const fileThere = async (path: string) => (await import('@tauri-apps/plugin-fs')).exists(path).catch(() => true);

export async function chooseWatchFolder(instead?: string): Promise<void> {
  const dir = await pickFolder('Choose an export folder');
  if (!dir) return;
  const has = roots();
  if (has.some((r) => r.path === dir)) {
    await lookNow();
    return ui.toast(`“${nameOf(dir)}” is already on the list`);
  }
  const around = has.find((r) => r.path !== instead && isInside(dir, r.path));
  if (around) return ui.toast(`“${nameOf(dir)}” is inside “${nameOf(around.path)}”, so Pocket watches it already`);
  // A folder around one that's watched takes its place.
  for (const r of has) if (r.path === instead || isInside(r.path, dir)) removeWatchFolder(r.path);
  chosen.add(dir);
  // Default: only what's exported from now on. askAboutExisting offers what's there.
  useWatcher.setState((s) => ({ roots: [...s.roots, newRoot(dir, Date.now())] }));
  saveRoots();
  await watchRoot(dir);
  await sync(true);
  await findSongs([]);
  await askAboutExisting(dir);
}

/** Stops watching it. The folder and the songs from it stay. */
export function removeWatchFolder(root: string) {
  endWatch(root);
  putAside(root);
  chosen.delete(root);
  memory.questions = memory.questions.flatMap((q): Question[] => {
    if (q.kind === 'version') return isInside(q.path, root) ? [] : [q];
    if (q.kind !== 'deleted') return [];
    const files = q.files.filter((f) => !isInside(f.path, root));
    return files.length ? [{ ...q, files }] : [];
  });
  const other = (e: Entry) => !isInside(e.path, root);
  useWatcher.setState((s) => ({ roots: s.roots.filter((r) => r.path !== root), files: s.files.filter(other), folders: s.folders.filter(other) }));
  saveRoots();
  changed();
}

// ---------------------------------------------------------------- files from Pocket

/** A file Pocket itself saved into a watched folder isn't a new export. */
export async function markSaved(path: string, track: string | null) {
  if (!owner || !rootOf(path)) return;
  index.set(path, { sig: (await statFile(path)).sig, track, ...(track && fileOf(track) ? { copy: true as const } : {}) });
  changed();
}

/** Puts a song's file in a folder: a watched one, one inside that, or any other that was chosen. Never over something else. Resolves with where it is. */
export async function putFile(dir: string, name: string, bytes: Uint8Array, track: string, date: number): Promise<string> {
  const mine = session;
  // In turn, so nobody sees it half written and takes it for a new export.
  const path = await inTurn(async () => {
    const root = roots().find((r) => dir === r.path || isInside(dir, r.path));
    const fs = await import('@tauri-apps/plugin-fs');
    if (mine !== session || (root ? !root.active : !(await fs.exists(dir).catch(() => false)))) throw new Error(`Pocket can’t get to “${nameOf(dir)}” right now.`);
    const allowed = root ? paths() : [dir];
    const taken = new Set<string>();
    let target: string;
    while (await fs.exists((target = joinPath(dir, freeName(name, (n) => taken.has(n)))))) taken.add(nameOf(target));
    try {
      await fs.writeFile(target, bytes);
      // The date it was exported on: that's how any computer tells it's this version, and not a newer one.
      await invoke('set_file_date', { roots: allowed, path: target, ms: Math.round(date) }).catch(() => {});
      if (root) index.set(target, { sig: (await statFile(target)).sig, track, ...(fileOf(track) ? { copy: true as const } : {}) });
    } catch (e) {
      // Half a file (the disk is full?) must not be uploaded as an export.
      await invoke('move_to_trash', { roots: allowed, paths: [target] }).catch(() => {});
      throw new Error(messageOf(e), { cause: e });
    }
    changed();
    return target;
  });
  await sync();
  return path;
}
