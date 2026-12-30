// The same projects on every device. Each device has its own copy and works on that, also offline; this
// brings the copies together. What changed on two devices at once is kept twice, never mixed.
import type { ProjectRef, ProjectSourceRef } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { useLive } from '@/lib/live';
import { isLocalId } from '@/lib/localLibrary';
import { sendPart } from '@/lib/sendPart';
import { kv } from '@/lib/storage';
import { whoAmI } from '@/lib/whoAmI';
import { useAuth } from '@/stores/auth';
import * as files from './projectFiles';
import { inOrder, listed, loadProjects, markOf, openProject, type Project, setFetchFile, useProjects } from './projects';
import type { SavedSource } from './sources';
import { dragging, useEditor } from './store';

/** `failed`: why the last try didn't work, unless it's just offline. */
export const useProjectSync = create<{ failed: string | null; sending: string | null }>(() => ({ failed: null, sending: null }));

const user = () => useAuth.getState().user?.id ?? null;
const changed = (p: Project) => p.sent !== markOf(p);
/** Songs that are only on one device don't leave it, not in a project either. */
export const onlyHere = (p: Project) => p.sources.find((s) => isLocalId(s.song?.id));

const DELETED = 'pocket.editor.deleted';
const deleted = async () => (await kv.get<{ user: string; id: string }[]>(DELETED)) ?? [];
/** It's about to be deleted here: tells the server, now or when there's a connection. */
export async function forget(p: Project) {
  if ((await files.get(p.id))?.rev === undefined) return;
  await kv.set(DELETED, [...(await deleted()), { user: p.userId, id: p.id }]);
  syncSoon(0);
}

// ---------------------------------------------------------------- one round

const RESTS = [1000, 3000, 9000];
async function sturdy<T>(call: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await call();
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status > 0 && e.status < 500) || n >= RESTS.length) throw e;
      await new Promise((r) => setTimeout(r, RESTS[n]));
    }
  }
}

const refsOf = (p: Project): ProjectSourceRef[] => p.sources.map((s) => ({ id: s.id, ...(s.song ? { version: s.song.version.id } : null) }));

/** Sends the files the cloud asks for, as far as they're here. */
async function sendFiles(p: Project, ids: string[]) {
  const wanted = p.sources.filter((x) => ids.includes(x.id) && !isLocalId(x.song?.id));
  let all = wanted.length > 0;
  try {
    for (const s of wanted) {
      const file = await files.toSend(p.id, s);
      if (!file) {
        all = false;
        continue;
      }
      useProjectSync.setState({ sending: p.id });
      const { ready, partSize, partCount } = await sturdy(() => api.startProjectFile(s.id, file.size));
      if (ready) continue;
      const parts: { partNumber: number; etag: string }[] = [];
      for (let n = 1; n <= partCount; n++) {
        const chunk = await file.readChunk((n - 1) * partSize, Math.min(file.size, n * partSize));
        parts.push(await sturdy(() => sendPart(api.projectPartUrl(s.id, n), chunk, () => {})));
      }
      await sturdy(() => api.finishProjectFile(s.id, parts));
    }
  } finally {
    useProjectSync.setState({ sending: null });
  }
  return all;
}

/** Writes what became of a project, next to whatever was changed in it meanwhile. */
const note = (id: string, p: Pick<Project, 'rev' | 'sent'>) =>
  inOrder(async () => {
    const now = await files.get(id);
    if (now) await files.put({ ...now, ...p });
    if (now) listed({ ...now, ...p });
  });

/** True: it's in the cloud as it is here. False: something else got there first. */
async function push(p: Project): Promise<boolean> {
  const { rev, sent: _, ...data } = p;
  const mark = markOf(p);
  const put = () => sturdy(() => api.putProject(p.id, { base: rev ?? 0, mark, data: JSON.stringify(data), sources: refsOf(p) }));
  let done = await put();
  // Its files first, then once more.
  if ('missing' in done) {
    if (!(await sendFiles(p, done.missing))) return true;
    done = await put();
  }
  if (!('rev' in done)) return false;
  await note(p.id, { rev: done.rev, sent: mark });
  return true;
}

const isOpen = (id: string) => useEditor.getState().project === id;

/** The one from the cloud, instead of the one here. */
async function pull(ref: ProjectRef, here: Project | undefined, userId: string) {
  const { rev, mark, data } = await sturdy(() => api.project(ref.id));
  const next: Project = { ...(data as Project), id: ref.id, userId, rev, sent: mark };
  let reopen = false;
  await inOrder(async () => {
    const now = await files.get(ref.id);
    // Changed while this was on its way: the next round sorts it out.
    if (here && now && markOf(now) !== markOf(here)) return;
    if (isOpen(ref.id)) {
      const s = useEditor.getState();
      if (s.saved !== 'yes' || s.playing || dragging()) return;
      reopen = true;
    }
    await files.put(next);
    listed(next);
    const used = new Set(next.sources.map((s) => s.id));
    const gone = (await files.sourcesIn(ref.id)).filter((s) => !used.has(s));
    if (gone.length) await files.dropFiles(ref.id, gone);
  });
  if (reopen) await openProject(next);
}

/** Changed here and somewhere else: the one here goes on as a project of its own. */
async function keepBoth(p: Project) {
  const { name } = await whoAmI();
  await inOrder(async () => {
    const now = (await files.get(p.id)) ?? p;
    const { rev: _, sent: __, ...rest } = now;
    const copy: Project = { ...rest, id: files.newId(), name: `${now.name} (${name})`, named: true };
    for (const s of now.sources) {
      const f = await files.fileOf(now.id, s);
      if (f) await files.putFile(copy.id, s.id, f);
    }
    await files.put(copy);
    if (isOpen(p.id)) useEditor.setState({ project: copy.id, name: copy.name });
    await files.remove(p.id);
    listed(copy, p.id);
  });
}

async function round(userId: string): Promise<boolean> {
  for (const d of await deleted()) {
    if (d.user !== userId) continue;
    await sturdy(() => api.deleteProject(d.id));
    await kv.set(DELETED, (await deleted()).filter((x) => x.id !== d.id));
  }
  const cloud = new Map((await sturdy(() => api.projects())).map((r) => [r.id, r]));
  const mine = (await files.all()).filter((p) => p.userId === userId);
  let again = false;
  const stop = () => user() !== userId;
  let failure: unknown = null;
  /** One that doesn't work doesn't hold up the rest. */
  const each = async (job: () => Promise<unknown>) => {
    try {
      await job();
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) throw e;
      failure ??= e;
    }
  };

  for (const r of cloud.values()) {
    if (stop()) return false;
    const p = mine.find((x) => x.id === r.id);
    await each(async () => {
      if (p && r.mark === markOf(p)) {
        // The same. (Maybe the answer to sending it never got here.)
        if (p.rev !== r.rev || p.sent !== r.mark) await note(p.id, { rev: r.rev, sent: r.mark });
      } else if (!p || (p.rev !== r.rev && !changed(p))) await pull(r, p, userId);
      else if (p.rev !== r.rev) {
        await keepBoth(p);
        again = true;
      }
      if (p && r.missing.length) await sendFiles(p, r.missing);
    });
  }
  for (const p of mine) {
    if (stop()) return false;
    const r = cloud.get(p.id);
    await each(async () => {
      if (p.rev !== undefined && !r) {
        // Deleted on another device, while nothing was changed here. (One that's open waits.)
        if (!changed(p)) {
          if (!isOpen(p.id)) await inOrder(async () => (await files.remove(p.id), listed(null, p.id)));
          return;
        }
        await note(p.id, { rev: undefined, sent: undefined });
        again = true;
      } else if (changed(p) && (!r || p.rev === r.rev) && !onlyHere(p) && !(await push(p))) again = true;
    });
  }
  if (failure) throw failure;
  return again;
}

// ---------------------------------------------------------------- when

/** Only one tab of a browser at a time: they share the projects. */
const alone = async (job: () => Promise<void>) => {
  const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks;
  return locks ? locks.request('pocket-projects', job) : job();
};
let timer: ReturnType<typeof setTimeout> | undefined;
let going: Promise<void> | null = null;
let more = false;

export function syncSoon(ms = 3000) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (going) more = true;
    else going = sync().finally(() => {
      going = null;
      if (more) syncSoon(500);
      more = false;
    });
  }, ms);
}
async function sync() {
  const id = user();
  if (!id) return;
  try {
    await alone(async () => {
      for (let n = 0; n < 3 && (await round(id)); n++);
    });
    useProjectSync.setState({ failed: null });
  } catch (e) {
    // Offline: it goes on when there's a connection again.
    useProjectSync.setState({ failed: e instanceof ApiError && e.status === 0 ? null : (e as Error).message || 'Something went wrong.' });
  }
}

/** A project's file that isn't on this device yet. */
setFetchFile(async (p: Project, s: SavedSource) => {
  const song = s.song && !isLocalId(s.song.id) ? s.song : null;
  const version = song && (await api.versions(song.id).catch((e: ApiError) => (e.status ? [] : Promise.reject(e)))).find((v) => v.id === song.version.id);
  // Its song was deleted, or it never was one.
  const url = version ? version.url : (await api.projectFile(s.id)).url;
  await files.download(p.id, s, url);
});

let started = false;
/** From when someone is signed in. */
export function startProjectSync() {
  if (started) return;
  started = true;
  // Not among the first things the app does.
  if (user()) syncSoon(6000);
  useAuth.subscribe((s, was) => s.user?.id !== was.user?.id && s.user && syncSoon(6000));
  useLive.subscribe((s, was) => {
    if (s.projects !== was.projects) syncSoon(400);
    else if (s.connected && !was.connected) syncSoon(2000);
  });
  useEditor.subscribe((s, was) => s.saved === 'yes' && was.saved === 'saving' && syncSoon());
  useProjects.subscribe(({ list }) => list?.some((p) => changed(p) && !onlyHere(p)) && syncSoon());
}
/** The page with the projects is open. */
export async function showProjects() {
  await loadProjects();
  syncSoon(0);
}
