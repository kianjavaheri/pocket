// Saved editor projects. They save themselves, on this computer: the clips, and a copy of every file
// in them, so a project still opens when the song or video it was made from is gone.
import * as E from '@shared/edit';
import { create } from 'zustand';

import { useAuth } from '@/stores/auth';
import { ui } from '@/stores/ui';
import { reopen, type SavedSource, sourceOf, toSave } from './sources';
import { closeProject, dragging, inLine, projectName, sessionNow, useEditor } from './store';
import { pause } from './transport';

export interface Project {
  id: string;
  /** Whose it is: another account signed in here doesn't see it. */
  userId: string;
  name: string;
  /** The name was typed, not taken from the first file. */
  named: boolean;
  savedAt: number;
  edit: E.Edit;
  sources: SavedSource[];
  /** Seconds. */
  length: number;
  snap: boolean;
}

export const useProjects = create<{ list: Project[] | null }>(() => ({ list: null }));

// ---------------------------------------------------------------- storage

let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('pocket-editor', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
      req.result.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Storage is unavailable.'));
  });
  opening.catch(() => (opening = null));
  return opening;
}

/** Runs requests together and resolves once they're safely committed. */
async function run<T>(mode: IDBTransactionMode, fn: (projects: IDBObjectStore, files: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'files'], mode);
    const req = fn(tx.objectStore('projects'), tx.objectStore('files'));
    const fail = () => {
      const name = tx.error?.name;
      reject(name === 'QuotaExceededError' ? new Error('There isn’t enough free space on this computer.') : (tx.error ?? new Error('Storage error.')));
    };
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = fail;
    tx.onabort = fail;
  });
}

const keyOf = (project: string, source: string) => `${project}/${source}`;
const ofProject = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);
const filesOf = async (id: string) => ((await run('readonly', (_, files) => files.getAllKeys(ofProject(id)))) ?? []) as string[];

/** Bigger than this isn't read into memory first. */
const IN_MEMORY = 1024 ** 3;
/** A picked file only points at the original, which can be moved or deleted: the copy is of what's in it. */
const copyOf = async (f: File) => (f.size > IN_MEMORY ? f : new Blob([await f.arrayBuffer()], { type: f.type }));

// ---------------------------------------------------------------- saving

const userId = () => useAuth.getState().user?.id ?? null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** One at a time, in order. */
let queue: Promise<unknown> = Promise.resolve();
let persisted = false;
let told = false;

/** Writes down what's on the track now. */
export function saveNow(savedAt = Date.now()): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  const s = useEditor.getState();
  const user = userId();
  if (!user || !s.edit.sources.length) return Promise.resolve();
  // Half a drag isn't something to keep.
  if (dragging()) {
    later();
    return Promise.resolve();
  }
  const id = s.project ?? crypto.randomUUID();
  const mine = sessionNow();
  // Taken now: by the time it's written the project may be closed.
  const sources = [...new Set([...s.edit.sources, ...s.edit.clips.map((c) => c.src)])].map(sourceOf);
  const project: Omit<Project, 'sources'> = {
    id,
    userId: user,
    name: projectName(s).trim() || 'Untitled',
    named: s.name !== null,
    savedAt,
    edit: s.edit,
    length: E.totalOf(s.edit, sourceOf),
    snap: s.snap,
  };
  useEditor.setState({ project: id, saved: 'saving' });
  const job = queue.then(async () => {
    if (!persisted) {
      persisted = true;
      void navigator.storage?.persist?.().catch(() => {});
    }
    const there = new Set(await filesOf(id));
    for (const src of sources) {
      const key = keyOf(id, src.id);
      if (there.has(key)) continue;
      const copy = await copyOf(src.original);
      await run('readwrite', (_, files) => void files.put(copy, key));
    }
    const whole: Project = { ...project, sources: await Promise.all(sources.map(toSave)) };
    await run('readwrite', (projects) => void projects.put(whole));
    useProjects.setState(({ list }) => ({ list: list && [whole, ...list.filter((p) => p.id !== id)].sort((a, b) => b.savedAt - a.savedAt) }));
    told = false;
    if (mine === sessionNow() && !timer) useEditor.setState({ saved: 'yes' });
  });
  queue = job.catch((e: Error) => {
    if (mine === sessionNow()) useEditor.setState({ saved: 'failed' });
    // Once: it tries again with every change.
    if (!told) ui.toast(`This project couldn’t be saved. ${e.message}`);
    told = true;
  });
  return queue as Promise<void>;
}

function later() {
  clearTimeout(timer);
  timer = setTimeout(() => void saveNow(), 700);
}
useEditor.subscribe((s, p) => {
  if (s.edit === p.edit && s.past === p.past && s.name === p.name && s.snap === p.snap) return;
  // Just opened, or closed.
  if (!s.edit.sources.length || (s.saved === 'yes' && p.project !== s.project)) return;
  later();
  // Undone until nothing was left, then started on something else: that isn't the same project any more.
  const other = !p.edit.sources.length && s.project && p.future.at(-1)?.edit !== s.edit;
  if (other || s.saved !== 'saving') useEditor.setState({ saved: 'saving', ...(other ? { project: null, name: null } : null) });
});
const leaving = () => {
  if (timer) void saveNow();
};
window.addEventListener('pagehide', leaving);
document.addEventListener('visibilitychange', () => document.hidden && leaving());

// Someone else may sign in next.
useAuth.subscribe((s, p) => {
  if (s.user?.id === p.user?.id) return;
  useProjects.setState({ list: null });
  if (s.status === 'signedOut') {
    clearTimeout(timer);
    timer = undefined;
    closeProject();
  }
});

// ---------------------------------------------------------------- the list

export async function loadProjects() {
  const user = userId();
  if (!user || useProjects.getState().list) return;
  try {
    const all = ((await run('readonly', (projects) => projects.getAll())) ?? []) as Project[];
    if (user === userId()) useProjects.setState({ list: all.filter((p) => p.userId === user).sort((a, b) => b.savedAt - a.savedAt) });
  } catch {
    useProjects.setState({ list: [] });
  }
}

export const sizeOf = (p: Project) => p.sources.reduce((n, s) => n + s.file.size, 0);

/** Saves what's open and goes back to the start. */
export function close() {
  pause();
  const id = useEditor.getState().project;
  if (timer) void saveNow();
  closeProject();
  if (id) void tidy(id);
}
/** Closes it, unless that would lose work that couldn't be saved. */
export async function leave(): Promise<boolean> {
  if (useEditor.getState().saved === 'failed') {
    await saveNow();
    if (
      useEditor.getState().saved === 'failed' &&
      !(await ui.confirm({ title: 'Leave without saving?', message: 'This project couldn’t be saved, so your latest changes will be lost.', confirmLabel: 'Leave', destructive: true }))
    )
      return false;
  }
  close();
  return true;
}
/** Files that were taken out of the project. They stay while it's open: undo can bring them back. */
const tidy = (id: string) =>
  (queue = queue.then(async () => {
    const p = (await run('readonly', (projects) => projects.get(id))) as Project | undefined;
    if (!p || useEditor.getState().project === id) return;
    const used = new Set(p.sources.map((s) => keyOf(id, s.id)));
    const gone = (await filesOf(id)).filter((k) => !used.has(k));
    if (gone.length) await run('readwrite', (_, files) => gone.forEach((k) => files.delete(k)));
  }).catch(() => {}));

export async function openProject(p: Project) {
  if (useEditor.getState().opening.length) return;
  close();
  const mine = sessionNow();
  useEditor.setState({ opening: [p.name] });
  // Files dropped meanwhile wait, and are added to it.
  await inLine(() => bringBack(p, mine));
}
async function bringBack(p: Project, mine: number) {
  try {
    await queue;
    for (const s of p.sources) {
      const blob = (await run('readonly', (_, files) => files.get(keyOf(p.id, s.id)))) as Blob | undefined;
      if (!blob) throw new Error(`“${s.name}” is missing from it.`);
      if (mine !== sessionNow()) return;
      await reopen(s, blob);
    }
    if (mine !== sessionNow()) return;
    useEditor.setState({ edit: p.edit, name: p.named ? p.name : null, snap: p.snap, project: p.id, saved: 'yes', opening: [] });
    // From before cards had pictures.
    if (p.sources.some((s) => !s.shape)) void saveNow(p.savedAt);
  } catch (e) {
    if (mine !== sessionNow()) return;
    closeProject();
    ui.toast(`“${p.name}” couldn’t be opened. ${(e as Error).message}`);
  }
}

const change = async (job: () => Promise<unknown>) => {
  const done = queue.then(job);
  queue = done.catch(() => {});
  try {
    await done;
  } catch (e) {
    ui.toast((e as Error).message || 'That didn’t work. Try again.');
  }
};

export const renameProject = (p: Project, name: string) =>
  change(async () => {
    const next = { ...p, name, named: true };
    await run('readwrite', (projects) => void projects.put(next));
    useProjects.setState(({ list }) => ({ list: list && list.map((x) => (x.id === p.id ? next : x)) }));
  });

export const copyProject = (p: Project) =>
  change(async () => {
    const next: Project = { ...p, id: crypto.randomUUID(), name: `${p.name} copy`, named: true, savedAt: Date.now() };
    for (const s of p.sources) {
      const blob = (await run('readonly', (_, files) => files.get(keyOf(p.id, s.id)))) as Blob | undefined;
      if (blob) await run('readwrite', (_, files) => void files.put(blob, keyOf(next.id, s.id)));
    }
    await run('readwrite', (projects) => void projects.put(next));
    useProjects.setState(({ list }) => ({ list: list && [next, ...list] }));
  });

export const deleteProject = (p: Project) =>
  change(async () => {
    await run('readwrite', (projects, files) => {
      projects.delete(p.id);
      files.delete(ofProject(p.id));
    });
    useProjects.setState(({ list }) => ({ list: list && list.filter((x) => x.id !== p.id) }));
  });
