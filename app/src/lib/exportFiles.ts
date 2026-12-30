// The rules for files in the watched folders and their subfolders: which song a file belongs to, and what
// happened when files moved, were copied or disappeared. No disk or server in here (see exportWatcher.ts).
import { titleFromFilename, titleKey } from '@shared/types';

// ---------------------------------------------------------------- paths (Mac and Windows)

const sepOf = (path: string) => (path.includes('\\') ? '\\' : '/');
export const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
export const dirOf = (path: string) => path.slice(0, Math.max(0, path.length - nameOf(path).length - 1));
export const joinPath = (dir: string, name: string) => `${dir}${dir.endsWith(sepOf(dir)) ? '' : sepOf(dir)}${name}`;
/** Somewhere below `dir`. */
export const isInside = (path: string, dir: string) => path.length > dir.length && path.startsWith(dir.endsWith(sepOf(dir)) ? dir : dir + sepOf(dir));
/** Where `path` is after `from` (it, or a folder it's in) became `to`. */
export const pathAfter = (path: string, from: string, to: string) => (path === from ? to : isInside(path, from) ? to + path.slice(from.length) : path);

/** What to call each watched folder. Two with the same name also say what they're in. */
export function rootNames(roots: { path: string }[]): Map<string, string> {
  const names = roots.map((r) => nameOf(r.path) || r.path);
  return new Map(roots.map((r, i) => [r.path, names.filter((n) => n === names[i]).length > 1 ? `${names[i]} (${nameOf(dirOf(r.path)) || dirOf(r.path)})` : names[i]!]));
}

/** A name like "beat 2.wav" that isn't taken yet. */
export function freeName(name: string, taken: (name: string) => boolean, folder = false): string {
  if (!taken(name)) return name;
  const dot = folder ? -1 : name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; ; n++) if (!taken(`${base} ${n}${ext}`)) return `${base} ${n}${ext}`;
}

/** Why a file or folder can't be called that, or null. The rules of Windows, which are the strictest: folders get synced. */
export function nameProblem(name: string): string | null {
  if (!name.trim()) return 'It needs a name.';
  if (name.startsWith('.')) return 'A name can’t start with a dot: the computer would hide it.';
  if (/[/\\:*?"<>|]/.test(name)) return 'A name can’t have any of these in it: / \\ : * ? " < > |';
  if (/[. ]$/.test(name)) return 'A name can’t end with a dot or a space.';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return 'Windows doesn’t allow that name.';
  return name.length > 200 ? 'That name is too long.' : null;
}

// ---------------------------------------------------------------- what's known about each file

export interface Known {
  /** Size and date of the file that was uploaded (or found to be in Pocket already). */
  sig: string;
  /** Its song. null: looked up, and it has none. Missing: not looked up yet. */
  track?: string | null;
  /** The file isn't there any more. Kept, so that exporting it again still finds its song. */
  gone?: true;
  /** Not in Pocket, and not going to be by itself: it was here before Pocket watched, and the owner only wants new ones. */
  skip?: true;
  /** A copy of a file whose song this is. Exported again, it isn't that song any more by itself. */
  copy?: true;
}
/** By full path. */
export type Index = Map<string, Known>;

export interface SongLite {
  id: string;
  title: string;
  updatedAt: number;
  currentVersion?: { filename: string } | null;
}

export type Place =
  /** Another version of this song. */
  | { as: 'version'; track: string }
  /** Nothing like it here: the server files it (a new song, or a stem of one). */
  | { as: 'new' }
  /** The same name as a song in another folder: a song of its own, and a question whether it's a version of one of these. */
  | { as: 'apart'; like: string[] };

const keyOf = (filename: string) => titleKey(titleFromFilename(filename));

/**
 * Which song an exported file belongs to. The same name in the same folder is a new version; the same name
 * in another folder is a different song. `answers`: files the owner said belong to a song.
 */
export function placeFor(path: string, root: string, index: Index, songs: SongLite[], answers: Record<string, string> = {}): Place {
  const byId = new Map(songs.map((s) => [s.id, s]));
  const here = index.get(path);
  const own = here?.copy ? undefined : here?.track;
  if (own && byId.has(own)) return { as: 'version', track: own };
  const said = answers[path];
  if (said && byId.has(said)) return { as: 'version', track: said };

  const dir = dirOf(path);
  const key = keyOf(nameOf(path));
  const like = new Map<string, SongLite>();
  for (const s of songs) if (titleKey(s.title) === key || (s.currentVersion && keyOf(s.currentVersion.filename) === key)) like.set(s.id, s);
  const dirs = new Map<string, Set<string>>();
  for (const [p, k] of index) {
    const s = k.track ? byId.get(k.track) : undefined;
    if (!s) continue;
    // Also under the names it was exported as: it may have been renamed in Pocket.
    if (keyOf(nameOf(p)) === key) like.set(s.id, s);
    if (!k.copy) dirs.set(s.id, (dirs.get(s.id) ?? new Set()).add(dirOf(p)));
  }
  if (!like.size) return { as: 'new' };
  const list = [...like.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const beside = list.find((s) => dirs.get(s.id)?.has(dir));
  if (beside) return { as: 'version', track: beside.id };
  // From another device, or from before Pocket kept track of folders. In the export folder itself, a name
  // has always meant "that song".
  const loose = list.find((s) => !dirs.has(s.id));
  if (loose && dir === root) return { as: 'version', track: loose.id };
  return { as: 'apart', like: list.map((s) => s.id) };
}

export interface FileLite {
  path: string;
  sig: string;
}

/** What happened to the files since `index` was written: a moved or renamed file is still the same one. */
export function whatChanged(roots: string[], files: FileLite[], index: Index): { moves: [from: string, to: string][]; copies: [path: string, of: string][]; missing: string[]; back: string[] } {
  const here = new Map(files.map((f) => [f.path, f.sig]));
  const missing = new Map<string, string[]>();
  const present = new Map<string, string>();
  const back: string[] = [];
  for (const [p, k] of index) {
    if (!roots.some((r) => isInside(p, r))) continue;
    if (here.has(p)) {
      if (k.gone) back.push(p);
      if (here.get(p) === k.sig) present.set(k.sig, p);
    } else missing.set(k.sig, [...(missing.get(k.sig) ?? []), p]);
  }
  const moves: [string, string][] = [];
  const copies: [string, string][] = [];
  // Also where a file used to be: something else can have moved there.
  const fresh = files.filter((f) => !index.has(f.path) || (index.get(f.path)!.gone && index.get(f.path)!.sig !== f.sig));
  // The ones that kept their name first, so two files made in the same instant don't swap.
  for (const named of [true, false]) {
    for (const f of fresh) {
      if (moves.some(([, to]) => to === f.path)) continue;
      const from = missing.get(f.sig)?.find((p) => !named || nameOf(p) === nameOf(f.path));
      if (!from) continue;
      moves.push([from, f.path]);
      missing.set(f.sig, missing.get(f.sig)!.filter((p) => p !== from));
    }
  }
  const taken = new Set(moves.map(([, to]) => to));
  for (const f of fresh) {
    const of = taken.has(f.path) ? undefined : present.get(f.sig);
    if (of) copies.push([f.path, of]);
  }
  return { moves, copies, missing: [...missing.values()].flat().filter((p) => !index.get(p)!.gone), back: back.filter((p) => !taken.has(p)) };
}

// ---------------------------------------------------------------- folders that became collections

export interface FolderLink {
  collection: string;
  path: string;
  /** The folders inside it too. */
  deep: boolean;
  /** New songs in the folder are added as well. */
  keep: boolean;
  /** Files that were in it when the collection was made, still to be uploaded. */
  waiting: string[];
  /** Songs it has added: one taken out of the collection by hand doesn't come back. */
  added: string[];
}

export type Question =
  /** `track` came in from another folder under the name of one of `like`: is it a version of it? */
  | { kind: 'version'; path: string; track: string; like: string[] }
  /** Files that are gone from the folder, and their songs: keep those? */
  | { kind: 'deleted'; files: { path: string; track: string }[] }
  /** Songs in the folders inside, from before Pocket looked in there. */
  | { kind: 'subfolders'; songs: number; folders: number };

export const inFolder = (path: string, folder: string, deep: boolean) => (deep ? isInside(path, folder) : dirOf(path) === folder);
export const linkWants = (l: FolderLink, path: string) => l.waiting.includes(path) || (l.keep && inFolder(path, l.path, l.deep));
