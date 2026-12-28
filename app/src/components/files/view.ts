// The Files page: where you are in the folder, what's picked, and everything you can do to the files.
import { create } from 'zustand';

import { modKey } from '@/lib/desktop';
import { dirOf, freeName, isInside, joinPath, nameOf, nameProblem, pathAfter } from '@/lib/exportFiles';
import { type Entry, makeFolder, moveFiles, songsOnlyIn, trashFiles, useWatcher } from '@/lib/exportWatcher';
import { ui } from '@/stores/ui';
import { deleteSongs } from '../bulk';
import { choose } from './dialogs';

const isMac = modKey === '⌘';
export const FINDER = isMac ? 'Finder' : 'File Explorer';
export const TRASH = isMac ? 'Trash' : 'Recycle Bin';

export type SortBy = 'name' | 'date' | 'size' | 'kind';
export type SortOf = { by: SortBy; up: boolean } | null;
/** Clicking a column: up, down, then off again. */
export const nextFileSort = (by: SortBy, now: SortOf): SortOf => (now?.by !== by ? { by, up: true } : now.up ? { by, up: false } : null);

export interface FileFilter {
  /** "wav", "mp3"… */
  type: string | null;
  /** Only songs that are in Pocket, or only those that aren't. */
  pocket: 'in' | 'out' | null;
}
const NO_FILTER: FileFilter = { type: null, pocket: null };

interface FilesView {
  /** The folder on screen. */
  at: string;
  back: string[];
  forward: string[];
  /** Folders unfolded in the list. */
  open: Set<string>;
  selected: Set<string>;
  /** Where a ⇧-click starts from, and the row the arrow keys go on from. */
  anchor: string | null;
  lead: string | null;
  /** Null: by name, like any folder. */
  sort: SortOf;
  filter: FileFilter;
  /** What was unfolded before a filter unfolded everything with a match in it. */
  openBefore: Set<string> | null;
  /** Being renamed. */
  naming: string | null;
}

const start = { back: [], forward: [], open: new Set<string>(), selected: new Set<string>(), anchor: null, lead: null, naming: null, filter: NO_FILTER, openBefore: null };
export const useFiles = create<FilesView>(() => ({ at: '', ...start, sort: null }));

export const isFiltering = (f: FileFilter) => !!(f.type || f.pocket);
/** `holding`: the folders with something in them that passes. They unfold, so all of it is on screen. */
export function setFilter(filter: FileFilter, holding: Set<string>) {
  const { open, openBefore } = useFiles.getState();
  const before = openBefore ?? open;
  const on = isFiltering(filter);
  useFiles.setState({ filter, open: on ? new Set([...before, ...holding]) : before, openBefore: on ? before : null, selected: new Set(), anchor: null, lead: null, naming: null });
}
export const clearFilter = () => setFilter(NO_FILTER, new Set());

interface Step {
  moves: [from: string, to: string][];
  /** A folder made for it. */
  made?: string;
  /** Can't be undone from here. */
  trashed?: boolean;
}
let undos: Step[] = [];
let redos: Step[] = [];

// Another folder is watched (or another account signed in): start at its top, with nothing to undo.
useWatcher.subscribe((s, before) => {
  if (s.folder === before.folder) return;
  undos = redos = [];
  useFiles.setState({ at: s.folder ?? '', ...start });
});

const all = () => [...useWatcher.getState().folders, ...useWatcher.getState().files];
const isFolder = (path: string) => useWatcher.getState().folders.some((f) => f.path === path);

/** Where the page is: the nearest folder that's still there. */
export function placeNow(at: string, root: string, folders: Entry[]): string {
  const there = new Set(folders.map((f) => f.path));
  let p = at;
  while (p !== root && !there.has(p)) p = isInside(p, root) ? dirOf(p) : root;
  return p;
}

export function goTo(path: string) {
  const { at, back } = useFiles.getState();
  if (path === at) return;
  useFiles.setState({ at: path, back: [...back, at].slice(-50), forward: [], selected: new Set(), anchor: null, lead: null, naming: null });
}
export function step(dir: 'back' | 'forward'): boolean {
  const s = useFiles.getState();
  const to = s[dir].at(-1);
  if (to === undefined) return false;
  const other = dir === 'back' ? 'forward' : 'back';
  useFiles.setState({ at: to, [dir]: s[dir].slice(0, -1), [other]: [...s[other], s.at], selected: new Set(), anchor: null, lead: null, naming: null });
  return true;
}
export function fold(path: string, open?: boolean) {
  const now = new Set(useFiles.getState().open);
  if (open ?? !now.has(path)) now.add(path);
  else now.delete(path);
  useFiles.setState({ open: now });
}
export const pick = (paths: string[], lead = paths.at(-1) ?? null, anchor = lead) => useFiles.setState({ selected: new Set(paths), lead, anchor });

/** Without the ones inside a folder that's picked too: they go along with it. */
const outermost = (paths: string[]) => paths.filter((p) => !paths.some((x) => isInside(p, x)));
/** What's picked, still there. */
export function picked(): string[] {
  const there = new Set(all().map((f) => f.path));
  return outermost([...useFiles.getState().selected].filter((p) => there.has(p)));
}

/** The page follows what was moved. */
function follow(pairs: [string, string][]) {
  const now = (p: string) => pairs.reduce((x, [from, to]) => pathAfter(x, from, to), p);
  const s = useFiles.getState();
  const to = pairs.map(([, x]) => x);
  useFiles.setState({ at: now(s.at), back: s.back.map(now), forward: s.forward.map(now), open: new Set([...s.open].map(now)), openBefore: s.openBefore && new Set([...s.openBefore].map(now)), selected: new Set(to), lead: to.at(-1) ?? null, anchor: to.at(-1) ?? null });
}

// ---------------------------------------------------------------- changing files

const SURE = 'pocket.files.sure';
/** Once: these are the real files. */
async function sure(confirmLabel: string): Promise<boolean> {
  if (localStorage.getItem(SURE)) return true;
  const ok = await ui.confirm({
    title: 'This changes the real files',
    message: `Files shows the folder on your computer, not a copy of it. What you move or rename here also moves in ${FINDER}. ${modKey}Z undoes it.\n\nPocket won’t ask this again.`,
    confirmLabel,
  });
  if (ok) localStorage.setItem(SURE, '1');
  return ok;
}

const things = (paths: string[]) => (paths.length === 1 ? `“${nameOf(paths[0]!)}”` : `${paths.length} items`);
const folderName = (path: string) => nameOf(path) || path;

function did(s: Step, said?: string) {
  undos = [...undos, s].slice(-100);
  redos = [];
  if (said) ui.toast(said, { label: 'Undo', onPress: () => void undo() });
}

/** The names in a folder, however they're written: "Beat.wav" and "beat.wav" are the same to a computer. */
const namesIn = (dir: string) => new Set(all().flatMap((f) => (dirOf(f.path) === dir ? [nameOf(f.path).toLowerCase()] : [])));

export const canDrop = (paths: string[], dir: string) => outermost(paths).some((p) => dirOf(p) !== dir) && !paths.some((p) => p === dir || isInside(dir, p));

export async function moveInto(paths: string[], dir: string, made?: string) {
  const items = outermost(paths).filter((p) => dirOf(p) !== dir);
  if (!items.length || !canDrop(items, dir) || !(await sure('Move'))) return;
  const names = namesIn(dir);
  const clash: string[] = [];
  const pairs = items.map((p): [string, string] => {
    const name = freeName(nameOf(p), (n) => names.has(n.toLowerCase()), isFolder(p));
    if (name !== nameOf(p)) clash.push(p);
    names.add(name.toLowerCase());
    return [p, joinPath(dir, name)];
  });
  if (clash.length) {
    const one = clash.length === 1;
    const ok = await ui.confirm({
      title: one ? `There’s already a “${nameOf(clash[0]!)}” in ${folderName(dir)}` : `${clash.length} of these names are already in ${folderName(dir)}`,
      message: one ? `Keep both? The one you’re moving will be called “${nameOf(pairs.find(([p]) => p === clash[0])![1])}”.` : 'Keep both? The ones you’re moving get a number after their name.',
      confirmLabel: 'Keep both',
    });
    if (!ok) return;
  }
  const { done, error } = await moveFiles(pairs);
  if (done.length) {
    follow(done);
    if (!made) fold(dir, true);
    did({ moves: done, made }, error ? undefined : `Moved ${things(done.map(([p]) => p))} to ${folderName(dir)}`);
  }
  if (error) ui.toast(`Couldn’t move ${things([pairs[done.length]![0]])}. ${error}`);
}

/** Resolves false when the name can't be used, to go on typing. */
export async function rename(path: string, typed: string): Promise<boolean> {
  const stop = () => useFiles.setState({ naming: null });
  let name = typed.trim();
  const old = nameOf(path);
  const ext = isFolder(path) ? '' : (old.match(/\.[^.]+$/)?.[0] ?? '');
  // The part after the dot says what kind of file it is: it stays.
  if (name && ext && !name.toLowerCase().endsWith(ext.toLowerCase())) name += ext;
  if (!name || name === ext || name === old) {
    stop();
    return true;
  }
  const problem = nameProblem(name) ?? (name.toLowerCase() !== old.toLowerCase() && namesIn(dirOf(path)).has(name.toLowerCase()) ? 'There’s already something with that name here.' : null);
  if (problem) {
    ui.toast(problem);
    return false;
  }
  stop();
  // (Naming a folder that was just made here surprises nobody.)
  if (undos.at(-1)?.made !== path && !(await sure('Rename'))) return true;
  const { done, error } = await moveFiles([[path, joinPath(dirOf(path), name)]]);
  if (error) ui.toast(`Couldn’t rename it. ${error}`);
  else {
    follow(done);
    did({ moves: done });
  }
  return true;
}

export async function newFolder(dir: string, withPaths: string[] = []) {
  const names = namesIn(dir);
  const path = joinPath(dir, freeName('New folder', (n) => names.has(n.toLowerCase()), true));
  const error = await makeFolder(path);
  if (error) return ui.toast(`Couldn’t make a folder. ${error}`);
  // It has nothing in it that passes, so it wouldn't show.
  if (isFiltering(useFiles.getState().filter)) clearFilter();
  if (dir !== useFiles.getState().at) fold(dir, true);
  if (withPaths.length) await moveInto(withPaths, path, path);
  else did({ moves: [], made: path });
  pick([path]);
  useFiles.setState({ naming: path });
}

export async function trash(paths: string[]) {
  const items = outermost(paths);
  if (!items.length) return;
  const songs = songsOnlyIn(items);
  const inside = items.some(isFolder) ? useWatcher.getState().files.filter((f) => items.some((p) => isInside(f.path, p))).length : 0;
  const title = `Move ${things(items)} to the ${TRASH}?`;
  const what = inside ? `${inside === 1 ? 'The file' : `The ${inside} files`} inside ${inside === 1 ? 'goes' : 'go'} along. ` : '';
  let withSongs = false;
  if (songs.length) {
    const it = songs.length === 1 ? 'song' : 'songs';
    const answer = await choose({
      title,
      message: `${what}${songs.length === 1 ? `“${songs[0]!.title}” is` : `${songs.length} songs are`} in Pocket from here. Pocket has its own copy, so you can keep the ${it} without the ${songs.length === 1 ? 'file' : 'files'}.`,
      options: [
        { id: 'keep', label: `Keep the ${it} in Pocket` },
        { id: 'both', label: `Delete the ${it} from Pocket too`, destructive: true },
      ],
    });
    if (!answer) return;
    withSongs = answer === 'both';
  } else if (!(await ui.confirm({ title, message: `${what}You can put ${items.length === 1 && !inside ? 'it' : 'them'} back from there.`, confirmLabel: `Move to ${TRASH}`, destructive: true }))) return;
  const error = await trashFiles(items);
  if (error) return ui.toast(`Couldn’t delete it. ${error}`);
  undos = [...undos, { moves: [], trashed: true }];
  redos = [];
  pick([]);
  if (withSongs) await deleteSongs(songs.map((t) => t.id));
  else ui.toast(`Moved ${things(items)} to the ${TRASH}`);
}

export async function undo() {
  const s = undos.at(-1);
  if (!s) return ui.toast('Nothing to undo');
  undos = undos.slice(0, -1);
  if (s.trashed) return ui.toast(`To undo that, put it back from the ${TRASH} in ${FINDER}.`);
  const { done, error } = s.moves.length ? await moveFiles([...s.moves].reverse().map(([from, to]) => [to, from])) : { done: [], error: null };
  if (done.length) follow(done);
  if (error) return ui.toast(`Couldn’t undo all of it. ${error}`);
  if (s.made && !all().some((f) => isInside(f.path, s.made!))) await trashFiles([s.made]);
  redos = [...redos, s];
  ui.toast('Undone', { label: 'Redo', onPress: () => void redo() }); // (and not the offer to undo it again)
}

export async function redo() {
  const s = redos.at(-1);
  if (!s) return ui.toast('Nothing to redo');
  redos = redos.slice(0, -1);
  if (s.made) {
    const error = await makeFolder(s.made);
    if (error) return ui.toast(`Couldn’t do that again. ${error}`);
  }
  const { done, error } = s.moves.length ? await moveFiles(s.moves) : { done: [], error: null };
  if (done.length) follow(done);
  if (error) return ui.toast(`Couldn’t do all of that again. ${error}`);
  undos = [...undos, s];
}
