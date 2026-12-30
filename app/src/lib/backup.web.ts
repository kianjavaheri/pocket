// Desktop app: a copy of all your songs in a folder of your own, best on another drive. Once a day while Pocket is
// open, or when you ask.
import type { Track, TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { useAuth } from '@/stores/auth';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { api } from './api';
import { type BackupSource, type Disk, runBackup } from './backupRun';
import { isDesktop } from './desktop';
import { useWatcher } from './exportWatcher';

interface Kept {
  dir: string | null;
  /** By itself, once a day. */
  auto: boolean;
  /** When the last complete one finished. */
  last: number;
}
interface Backup extends Kept {
  running: { done: number; total: number } | null;
  error: string | null;
}
const off: Backup = { dir: null, auto: true, last: 0, running: null, error: null };
export const useBackup = create<Backup>(() => off);

const DAY = 24 * 3600_000;
let owner = '';
let stop = false;
const keep = (patch: Partial<Kept>) => {
  useBackup.setState(patch);
  const { dir, auto, last } = useBackup.getState();
  localStorage.setItem(`pocket.backup.${owner}`, JSON.stringify({ dir, auto, last }));
};
export const setAutoBackup = (auto: boolean) => keep({ auto });
export function forgetBackup() {
  stop = true;
  keep({ dir: null, last: 0 });
  useBackup.setState({ error: null });
}

const slashes = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const within = (a: string, b: string) => slashes(a) === slashes(b) || slashes(a).startsWith(`${slashes(b)}/`);

export async function chooseBackupFolder() {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, title: 'Choose a folder for your backup, best on another drive' });
  if (typeof dir !== 'string') return;
  // Pocket would take the copies there for new exports.
  if (useWatcher.getState().roots.some((r) => within(dir, r.path) || within(r.path, dir))) return ui.toast('Choose a folder that isn’t one of your export folders, or around one.');
  keep({ dir, last: 0 });
  void backUp();
}

function diskAt(root: string): Disk {
  const sep = root.includes('\\') ? '\\' : '/';
  const full = (p: string) => `${root.replace(/[/\\]+$/, '')}${sep}${p.split('/').join(sep)}`;
  const guard = <T,>(p: Promise<T>) =>
    p.catch((e) => {
      const why = typeof e === 'string' ? e : (e as Error).message;
      throw Object.assign(new Error(/space|ENOSPC|os error (28|112)/i.test(why) ? 'The backup’s drive is full.' : 'Pocket can’t write to the backup’s folder. Is its drive connected?'), { disk: true, cause: e });
    });
  const made = new Set<string>();
  return {
    async list() {
      const { readDir, stat, exists } = await import('@tauri-apps/plugin-fs');
      const out = new Map<string, number>();
      if (!(await guard(exists(root)))) await guard(Promise.reject(new Error('gone')));
      const look = async (dir: string): Promise<void> => {
        for (const e of await guard(readDir(dir ? full(dir) : root))) {
          const path = dir ? `${dir}/${e.name}` : e.name;
          if (e.isDirectory) await look(path);
          else if (e.isFile) out.set(path.normalize('NFC'), (await guard(stat(full(path)))).size);
        }
      };
      await look('');
      return out;
    },
    async readText(path) {
      const { exists, readFile } = await import('@tauri-apps/plugin-fs');
      return (await exists(full(path))) ? new TextDecoder().decode(await readFile(full(path))) : null;
    },
    async write(path, bytes) {
      const { mkdir, writeFile, rename } = await import('@tauri-apps/plugin-fs');
      const dir = path.split('/').slice(0, -1).join('/');
      if (dir && !made.has(dir)) {
        await guard(mkdir(full(dir), { recursive: true }));
        made.add(dir);
      }
      const part = full(`${path}.part`);
      await guard(writeFile(part, bytes));
      await guard(rename(part, full(path)));
    },
  };
}

function source(): BackupSource {
  const { tracks, stems, tags, collections } = useLibrary.getState();
  return {
    songs: tracks,
    tags,
    collections,
    async load(song) {
      await useLibrary.getState().ensureFresh(); // signed URLs expire
      const now = useLibrary.getState().tracks.find((t) => t.id === song.id);
      if (!now) return null;
      const mine = stems.filter((s) => s.parentId === song.id);
      const [versions, files, notes] = await Promise.all([api.versions(song.id), mine.length ? api.stemFiles(song.id) : [], api.notes(song.id)]);
      return { song: now, versions, stems: mine.map((stem) => ({ stem, files: files.filter((f) => f.trackId === stem.id) })), notes };
    },
    async bytes(_t: Track, v: TrackVersion) {
      const res = await fetch(v.url);
      if (!res.ok) throw new Error(`“${v.filename}” didn’t download.`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** `quiet`: by itself, so it only speaks up in Settings. */
export async function backUp(quiet = false) {
  const { dir, running } = useBackup.getState();
  if (!dir || running || !owner) return;
  const whose = owner;
  stop = false;
  useBackup.setState({ running: { done: 0, total: 0 }, error: null });
  try {
    await useLibrary.getState().refresh();
    if (useLibrary.getState().error) throw new Error('Pocket can’t reach your library right now.');
    const r = await runBackup(diskAt(dir), source(), {
      today: today(),
      onProgress: (done, total) => useBackup.setState({ running: { done, total } }),
      stopped: () => stop || owner !== whose || useAuth.getState().status !== 'signedIn',
    });
    if (stop || owner !== whose) return;
    if (r.failed.length) throw new Error(r.failed.length === 1 ? `“${r.failed[0]}” couldn’t be copied.` : `${r.failed.length} songs couldn’t be copied, like “${r.failed[0]}”.`);
    keep({ last: Date.now() });
    if (!quiet) ui.toast(r.added ? `Backed up ${r.added} new ${r.added === 1 ? 'file' : 'files'}` : 'Your backup is up to date');
  } catch (e) {
    if (owner !== whose) return;
    const error = (e as Error).message || 'Something went wrong.';
    useBackup.setState({ error });
    if (!quiet) ui.toast(error);
  } finally {
    useBackup.setState({ running: null });
  }
}
export const stopBackup = () => void (stop = true);

let timer: ReturnType<typeof setInterval> | undefined;
export function startBackup(userId: string) {
  if (!isDesktop) return;
  owner = userId;
  let kept: Partial<Kept> = {};
  try {
    kept = JSON.parse(localStorage.getItem(`pocket.backup.${userId}`) ?? '{}');
  } catch {
    // Not readable: as if it was never set.
  }
  useBackup.setState({ ...off, ...kept });
  clearInterval(timer);
  // Looks every ten minutes: the drive may be plugged in later.
  timer = setInterval(() => {
    const { auto, last } = useBackup.getState();
    if (auto && Date.now() - last > DAY) void backUp(true);
  }, 10 * 60_000);
}
export function endBackup() {
  clearInterval(timer);
  stop = true;
  owner = '';
  useBackup.setState(off);
}
