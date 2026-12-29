// Saved editor projects. They save themselves, on this device: the clips, and a copy of every file
// in them, so a project still opens when the song or video it was made from is gone. Where they're
// kept is in projectFiles.ts (browser and computer) and projectFiles.native.ts (iPhone).
import * as E from '@shared/edit';
import { create } from 'zustand';

import { useAuth } from '@/stores/auth';
import { ui } from '@/stores/ui';
import * as files from './projectFiles';
import { holdFiles, reopen, type SavedSource, sourceOf, toSave } from './sources';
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

// ---------------------------------------------------------------- saving

const userId = () => useAuth.getState().user?.id ?? null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** One at a time, in order. */
let queue: Promise<unknown> = Promise.resolve();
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
  const id = s.project ?? files.newId();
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
    const there = new Set(await files.sourcesIn(id));
    for (const src of sources) if (!there.has(src.id)) await files.putFile(id, src.id, src.original);
    const whole: Project = { ...project, sources: await Promise.all(sources.map(toSave)) };
    await files.put(whole);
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
  holdFiles(queue);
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
files.onLeaving(() => {
  if (timer) void saveNow();
});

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
    const all = await files.all();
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
    const p = await files.get(id);
    if (!p || useEditor.getState().project === id) return;
    const used = new Set(p.sources.map((s) => s.id));
    const gone = (await files.sourcesIn(id)).filter((k) => !used.has(k));
    if (gone.length) await files.dropFiles(id, gone);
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
      const file = await files.fileOf(p.id, s);
      if (!file) throw new Error(`“${s.name}” is missing from it.`);
      if (mine !== sessionNow()) return;
      await reopen(s, file);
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
    await files.put(next);
    useProjects.setState(({ list }) => ({ list: list && list.map((x) => (x.id === p.id ? next : x)) }));
  });

export const copyProject = (p: Project) =>
  change(async () => {
    const next: Project = { ...p, id: files.newId(), name: `${p.name} copy`, named: true, savedAt: Date.now() };
    for (const s of p.sources) {
      const file = await files.fileOf(p.id, s);
      if (file) await files.putFile(next.id, s.id, file);
    }
    await files.put(next);
    useProjects.setState(({ list }) => ({ list: list && [next, ...list] }));
  });

export const deleteProject = (p: Project) =>
  change(async () => {
    await files.remove(p.id);
    useProjects.setState(({ list }) => ({ list: list && list.filter((x) => x.id !== p.id) }));
  });
