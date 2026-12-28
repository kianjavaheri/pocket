// Desktop app: the export folder (e.g. FL Studio's render folder) and the folders inside it. New and
// re-rendered songs upload by themselves; files that move, are copied or disappear keep their songs.
// The rules are in exportFiles.ts. The Files page shows and changes what's in here.
import { titleFromFilename, titleKey, type Collection, type Track } from '@shared/types';
import { create } from 'zustand';

import { findTrack, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { isAudioFile, useUploads } from '@/stores/uploads';
import { api } from './api';
import { isDesktop } from './desktop';
import { type FolderLink, type Index, inFolder, isInside, dirOf, type Known, linkWants, nameOf, pathAfter, placeFor, type Question, whatChanged } from './exportFiles';
import { isLocalId } from './localLibrary';
import type { UploadSource } from './source';
import { analyzeFile } from './source.web';

/** Whose folder it is: each account on this computer has its own (their uploads must never mix). */
let owner = '';
const FOLDER = 'pocket.watch.folder';
/** When "only new exports" was chosen; 0 = everything in the folder. */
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

interface WatcherState {
  folder: string | null;
  /** Only new exports, or everything in the folder. */
  mode: WatchMode;
  active: boolean;
  error: string | null;
  uploadedCount: number;
  /** What's in the folder, at the last look. */
  files: Entry[];
  folders: Entry[];
  /** There's more than Pocket looks at. */
  capped: boolean;
  /** Looked at least once. */
  looked: boolean;
  /** What's known about each file, by path. */
  known: Index;
  questions: Question[];
  /** Folders that add their songs to a collection. */
  links: FolderLink[];
}

const nothing = { active: false, error: null, uploadedCount: 0, files: [], folders: [], capped: false, looked: false };

export const useWatcher = create<WatcherState>(() => ({
  folder: null, // read in startWatcher, once it's known who's signed in
  mode: 'new',
  ...nothing,
  known: new Map(),
  questions: [],
  links: [],
}));

// ---------------------------------------------------------------- what's kept

interface Memory {
  /** The folder whose files were gone through once, to tell what was there before. */
  base: string | null;
  /** Files the owner said are versions of a song. */
  answers: Record<string, string>;
  links: FolderLink[];
  questions: Question[];
}

let index: Index = new Map();
let memory: Memory = { base: null, answers: {}, links: [], questions: [] };

const read = <T,>(name: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(keyOf(name)) ?? 'null');
  } catch {
    return null;
  }
};

function load() {
  const { base = null, answers = {}, links = [], questions = [] } = read<Partial<Memory>>(MEMORY) ?? {};
  memory = { base, answers, links, questions };
  const kept = read<Record<string, Known>>(INDEX);
  index = new Map(Object.entries(kept ?? {}));
  if (kept) return;
  for (const [path, sig] of Object.entries(read<Record<string, string>>(SEEN) ?? {})) index.set(path, { sig });
}

let saving: ReturnType<typeof setTimeout> | undefined;
/** Shows and keeps what changed. A long list of uploads doesn't write everything after each one. */
function changed() {
  useWatcher.setState({ known: new Map(index), questions: memory.questions, links: memory.links });
  saving ??= setTimeout(saveNow, 400);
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

/** Songs and stems in the cloud (the ones only on this device can't get versions from here). */
const songs = () => {
  const { tracks, stems } = useLibrary.getState();
  return [...tracks, ...stems].filter((t) => !isLocalId(t.id));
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

/** Goes up when the folder or the account changes: answers for the one before are dropped. */
let session = 0;
let unwatch: (() => void) | null = null;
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

/** Look at the folder, sort out what moved or went away, and upload what's new. */
async function sync(launch = false): Promise<void> {
  const mine = session;
  const folder = useWatcher.getState().folder;
  if (!owner || !folder) return;
  try {
    const first = await inTurn(async () => {
      const scan = await invoke<{ files: Entry[]; folders: Entry[]; capped: boolean }>('scan_folder', { root: folder });
      if (mine !== session) return null;
      const files = audioIn(scan.files);
      const first = firstLook(folder, files);
      reconcile(folder, files, scan.capped);
      useWatcher.setState({ files: scan.files, folders: scan.folders, capped: scan.capped, looked: true });
      changed();
      return first;
    });
    if (mine !== session || first === null) return;
    void findSongs(first).then(() => fillCollections());
    await settle(launch);
  } catch (e) {
    if (mine !== session) return;
    console.warn('export folder', e);
    endWatch();
    useWatcher.setState({ error: whyNot(e) });
  }
}

/** The first time: what's there already isn't a new export. True when it was the first time. */
function firstLook(folder: string, files: AudioFile[]): boolean {
  if (memory.base === folder) return false;
  const before = memory.base;
  if (before && !isInside(before, folder) && !isInside(folder, before)) {
    // The same folder in another place (moved, or another drive letter)? Its files are still the ones they were.
    for (const f of files) {
      const k = index.get(pathAfter(f.path, folder, before));
      if (k?.sig === f.sig) index.set(f.path, { ...k });
    }
    memory.links = memory.links.map((l) => ({ ...l, path: pathAfter(l.path, before, folder), waiting: l.waiting.map((p) => pathAfter(p, before, folder)) }));
    memory.answers = Object.fromEntries(Object.entries(memory.answers).map(([p, t]) => [pathAfter(p, before, folder), t]));
  }
  for (const p of index.keys()) if (!isInside(p, folder)) index.delete(p);
  const since = Number(localStorage.getItem(keyOf(SINCE)) ?? Date.now());
  for (const f of files) {
    // Exported while Pocket was closed. (Folders inside weren't looked at before: that's asked about.)
    if (index.has(f.path) || (dirOf(f.path) === folder && f.mtime > since)) continue;
    index.set(f.path, { sig: f.sig, skip: true });
  }
  memory.base = folder;
  return true;
}

function reconcile(folder: string, files: AudioFile[], capped: boolean) {
  const here = new Set(files.map((f) => f.path));
  for (const f of live) {
    if (here.has(f.path)) continue;
    const now = files.find((x) => x.sig === f.sig && !index.has(x.path) && !isLive(x));
    if (now) f.path = now.path;
  }
  const { moves, copies, missing, back } = whatChanged(folder, files, index);
  for (const [from, to] of moves) applyMove(from, to);
  for (const [path, of] of copies) index.set(path, { ...index.get(of)!, ...(index.get(of)!.track ? { copy: true as const } : {}) });
  for (const p of back) delete index.get(p)!.gone;

  const now = Date.now();
  const found = new Set([...moves.flat(), ...back]);
  for (const p of missingSince.keys()) if (here.has(p) || found.has(p)) missingSince.delete(p);
  const lost: { path: string; track: string }[] = [];
  // With a part of the folder unread, a file that isn't in the list may well be there.
  for (const p of capped ? [] : missing) {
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

/** A file in the folder that this song came from. */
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
  const root = useWatcher.getState().folder;
  const others = [...index].filter(([p, k]) => k.track === track && !k.gone && p !== f.path && k.sig.startsWith(`${f.size}:`) && nameOf(p).toLowerCase() === f.name.toLowerCase());
  for (const [p] of others) if (await invoke<boolean>('same_files', { root, a: f.path, b: p }).catch(() => false)) return { copy: true };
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

/** After an update or choosing a folder: find the songs of files that were there already. */
async function findSongs(first: boolean) {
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
  if (!first || chosen) return;
  const inside = outside().filter((f) => dirOf(f.path) !== useWatcher.getState().folder);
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
      const place = placeFor(f.path, useWatcher.getState().folder ?? '', index, songs(), memory.answers);
      like = place.as === 'apart' ? place.like : [];
      return place.as === 'version' ? { trackId: place.track } : place.as === 'apart' ? { newSong: titleFromFilename(f.name) } : {};
    },
    onUploaded: (track) => {
      live.delete(f);
      file = null; // the list keeps finished uploads for a moment; don't hold a whole WAV with them
      if (mine !== session) return;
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
const outside = () => audioIn(useWatcher.getState().files).filter((f) => (!index.has(f.path) || index.get(f.path)!.skip) && !isLive(f));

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
  const root = useWatcher.getState().folder;
  const done: [string, string][] = [];
  let error: string | null = null;
  await inTurn(async () => {
    for (const [from, to] of pairs) {
      try {
        await invoke('move_path', { root, from, to });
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
  const error = await inTurn(() => invoke('make_folder', { root: useWatcher.getState().folder, path })).then(() => null, messageOf);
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
export async function trashFiles(paths: string[]): Promise<string | null> {
  const root = useWatcher.getState().folder;
  let error: string | null = null;
  await inTurn(async () => {
    try {
      await invoke('move_to_trash', { root, paths });
      for (const [p, k] of index) if (paths.some((x) => p === x || isInside(p, x))) k.gone = true;
      memory.links = memory.links.filter((l) => !paths.some((x) => l.path === x || isInside(l.path, x)));
    } catch (e) {
      error = messageOf(e);
    }
  });
  changed();
  await sync();
  return error;
}

export const showInFinder = (path: string) => invoke('reveal', { root: useWatcher.getState().folder, path }).catch((e) => ui.toast(messageOf(e)));

/** The Files page opened, or "Try again": show what's there now. */
export const lookNow = () => (useWatcher.getState().active ? sync() : watchFolder());

/** New songs in the folder don't go to its collection any more. */
export function stopAdding(link: FolderLink) {
  memory.links = memory.links.flatMap((l) => (l.collection !== link.collection || l.path !== link.path ? [l] : l.waiting.length ? [{ ...l, keep: false }] : []));
  changed();
}

// ---------------------------------------------------------------- starting, stopping, choosing

/** The folder was just picked, so what's in it is asked about right there (askAboutExisting). */
let chosen = false;

export async function startWatcher(userId: string): Promise<void> {
  if (!isDesktop) return;
  forget();
  owner = userId;
  adoptOldSettings();
  load();
  useWatcher.setState({ ...nothing, folder: localStorage.getItem(keyOf(FOLDER)), mode: localStorage.getItem(keyOf(SINCE)) === '0' ? 'all' : 'new', known: new Map(index), questions: memory.questions, links: memory.links });
  installRecovery();
  await watchFolder();
}

let recovering = false;
/** Back online, or back at the computer (a drive plugged in?): pick up what didn't work before. */
function installRecovery() {
  if (recovering) return;
  recovering = true;
  const again = () => {
    const { folder, active, error } = useWatcher.getState();
    if (!owner || !folder) return;
    if (!active && error) void watchFolder();
    else if (active && failed.size) {
      failed.clear();
      void sync(true);
    }
  };
  window.addEventListener('online', again);
  window.addEventListener('focus', again);
  window.addEventListener('pagehide', saveNow);
}

async function watchFolder(): Promise<void> {
  const folder = useWatcher.getState().folder;
  if (!folder) return;
  endWatch();
  const mine = session;
  try {
    const fs = await import('@tauri-apps/plugin-fs');
    const stop = await fs.watch(folder, () => lookSoon(), { recursive: true, delayMs: 500 });
    if (mine !== session) return stop();
    unwatch = stop;
    useWatcher.setState({ active: true, error: null });
  } catch (e) {
    console.warn('export folder', e);
    if (mine === session) useWatcher.setState({ active: false, error: whyNot(e) });
    return;
  }
  await sync(true);
}

/** Signed out: nothing from this folder may go to the next account. */
export function stopWatcher() {
  if (owner) saveNow();
  endWatch();
  forget();
  owner = '';
  useWatcher.setState({ ...nothing, folder: null, known: new Map(), questions: [], links: [] });
}

function forget() {
  session++;
  clearTimeout(saving);
  saving = undefined;
  chosen = false;
  index = new Map();
  memory = { base: null, answers: {}, links: [], questions: [] };
  for (const s of [live, checking, dismissed, failed, looks, missingSince]) s.clear();
}

function endWatch() {
  unwatch?.();
  unwatch = null;
  clearTimeout(timer);
  useWatcher.setState({ active: false });
}

/** Switch between uploading only new exports and everything in the folder. */
export async function setWatchMode(mode: WatchMode): Promise<void> {
  localStorage.setItem(keyOf(SINCE), mode === 'all' ? '0' : String(Date.now()));
  useWatcher.setState({ mode });
  const left = outside();
  if (mode === 'new') {
    for (const f of left) index.set(f.path, { ...index.get(f.path), sig: f.sig, skip: true });
    changed();
  } else if (!(await uploadFiles(left.map((f) => f.path)))) ui.toast('Everything in this folder is already in Pocket');
}

/**
 * What to upload: only new exports, or everything already in the folder too. After choosing a
 * folder it only asks when there's something to bring in; from settings it always opens.
 */
export async function askAboutExisting(always = false): Promise<void> {
  const n = outside().length;
  if (!n && !always) return;
  const mode = useWatcher.getState().mode;
  ui.actions({
    title: n ? `${n} song${n === 1 ? '' : 's'} in this folder ${n === 1 ? 'isn’t' : 'aren’t'} in Pocket` : 'Upload from this folder',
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
  localStorage.setItem(keyOf(FOLDER), dir);
  // Default: only what's exported from now on. askAboutExisting offers what's there.
  localStorage.setItem(keyOf(SINCE), String(Date.now()));
  session++;
  memory.questions = memory.questions.filter((q) => q.kind !== 'subfolders');
  for (const s of [checking, looks, missingSince]) s.clear();
  useWatcher.setState({ ...nothing, folder: dir, mode: 'new', questions: memory.questions });
  chosen = true;
  await watchFolder();
  await findSongs(false);
  await askAboutExisting();
}

export function clearWatchFolder() {
  endWatch();
  session++;
  localStorage.removeItem(keyOf(FOLDER));
  useWatcher.setState({ ...nothing, folder: null });
}

/** A file Pocket itself saved into the watched folder isn't a new export. */
export async function markSaved(path: string, track: string | null) {
  const { folder } = useWatcher.getState();
  if (!owner || !folder || !isInside(path, folder)) return;
  index.set(path, { sig: (await statFile(path)).sig, track: track && isLocalId(track) ? null : track, ...(track && fileOf(track) ? { copy: true as const } : {}) });
  changed();
}
