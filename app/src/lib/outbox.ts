// Edits to songs, versions and notes on their way to the server. Each one is written down first and
// sent right away; without a connection it waits here (across restarts) and goes out once there is one.
// Until then everything the server says is shown with the waiting edits on top.
import { autoStatus, type BarInfo, generalNotes, type Note, type NoteKind, type Track, type TrackVersion, type VersionFlare } from '@shared/types';
import { create } from 'zustand';

import type { TrackPatch } from './api';
import { ApiError } from './apiError';
import { mergeText } from './mergeText';

/** `versionId`: it goes along to another version of the song. */
export type NotePatch = { versionId?: string; body?: string; atMs?: number; endMs?: number | null; kind?: NoteKind; done?: boolean };
export type NewNote = { trackId: string; versionId: string | null; atMs: number; endMs?: number | null; kind?: NoteKind; body: string; /** The comment it answers. */ parentId?: string | null };
/** What the owner types in; null clears it back to detected (names: to its number and its file's name). */
export type VersionEdit = { bpm?: number | null; key?: string | null; bars?: BarInfo | null; label?: string | null; name?: string | null; madeFor?: string | null; flares?: VersionFlare[] };

type Change =
  | { kind: 'track'; trackId: string; patch: TrackPatch; base: { notesText?: string; notesBullets?: string; tagIds?: string[] } }
  | { kind: 'version'; trackId: string; versionId: string; patch: VersionEdit }
  | { kind: 'noteAdd'; note: Note }
  | { kind: 'noteUpdate'; noteId: string; patch: NotePatch; at: number }
  | { kind: 'noteDelete'; noteId: string };
type Op = Change & {
  id: string;
  /** Didn't go out right away, so the server's copy may have changed since. */
  late?: boolean;
  tries?: number;
};

type Send = <T>(method: string, path: string, body?: unknown) => Promise<T>;
interface Deps {
  send: Send;
  store: { get<T>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<void>; remove(key: string): Promise<void> };
  toast(message: string): void;
}

const MAX_TRIES = 8;
/** Edits to different songs and notes go out side by side. */
const LANES = 6;
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
const targetOf = (op: Change) => (op.kind === 'track' ? op.trackId : op.kind === 'version' ? op.versionId : op.kind === 'noteAdd' ? op.note.id : op.noteId);

/** How many edits are waiting for a connection. */
export const useOutbox = create<{ waiting: number }>(() => ({ waiting: 0 }));

let deps: Deps;
let onSynced = () => {};
let owner: string | null = null;
let ops: Op[] = [];
const sending = new Set<string>();
/** Callers waiting to hear how an edit went; settled as "saved here" when there's no connection. */
const waiters = new Map<string, { ok: () => void; no: (e: unknown) => void }[]>();
/** The last answer said there's no connection: edits don't wait for one. */
let down = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;

// What the server last said, to build on.
const tracks = new Map<string, Track>();
const versions = new Map<string, TrackVersion>();
const notes = new Map<string, Note>();

const key = () => `pocket.outbox.${owner}`;
let writing: Promise<unknown> = Promise.resolve();
function changed() {
  useOutbox.setState({ waiting: ops.filter((o) => o.late).length });
  if (!owner) return;
  const [at, now] = [key(), ops];
  writing = writing.then(() => (now.length ? deps.store.set(at, now) : deps.store.remove(at))).catch(() => {});
}

// ---------------------------------------------------------------- showing what's waiting

const patchVersion = (v: TrackVersion, p: VersionEdit): TrackVersion => ({
  ...v,
  ...(p.bpm !== undefined ? { bpm: p.bpm, bpmManual: p.bpm !== null } : {}),
  ...(p.key !== undefined ? { key: p.key || null, keyManual: !!p.key } : {}),
  ...(p.bars !== undefined ? { bars: p.bars } : {}),
  ...(p.label !== undefined ? { label: p.label } : {}),
  ...(p.name !== undefined ? { name: p.name } : {}),
  ...(p.madeFor !== undefined ? { madeFor: p.madeFor } : {}),
  ...(p.flares ? { flares: p.flares } : {}),
});
const withTags = (now: string[], base: string[] | undefined, mine: string[]) =>
  base ? [...now.filter((t) => !base.includes(t) || mine.includes(t)), ...mine.filter((t) => !base.includes(t) && !now.includes(t))] : mine;

function patchTrack(t: Track, op: Extract<Op, { kind: 'track' }>): Track {
  const { status, tagIds, title, ...rest } = op.patch;
  const next = { ...t, ...rest, ...(title ? { title } : {}) };
  for (const k of ['artist', 'album', 'genre', 'producer', 'vocalist', 'samples'] as const) if (next[k] === '') next[k] = null;
  if (tagIds) next.tagIds = withTags(t.tagIds, op.base.tagIds, tagIds);
  const had = generalNotes(t);
  if (op.patch.notesText !== undefined) next.notesText = mergeText(op.base.notesText ?? had.text, op.patch.notesText, had.text);
  if (op.patch.notesBullets !== undefined) next.notesBullets = mergeText(op.base.notesBullets ?? had.bullets, op.patch.notesBullets, had.bullets);
  // A copy saved before the two were split: settle which one it was before the style changes.
  if (op.patch.notesStyle) Object.assign(next, { notesText: next.notesText ?? had.text, notesBullets: next.notesBullets ?? had.bullets });
  if (status === 'auto') Object.assign(next, { statusAuto: true, status: autoStatus(t.versionCount, t.currentVersion?.durationMs) });
  else if (status) Object.assign(next, { statusAuto: false, status });
  return next;
}
function showTrack(t: Track): Track {
  let next = t;
  for (const op of ops) {
    if (op.kind === 'track' && op.trackId === t.id) next = patchTrack(next, op);
    else if (op.kind === 'version' && next.currentVersion?.id === op.versionId) next = { ...next, currentVersion: patchVersion(next.currentVersion, op.patch) };
  }
  return next;
}
function showVersion(v: TrackVersion): TrackVersion {
  return ops.reduce((x, op) => (op.kind === 'version' && op.versionId === v.id ? patchVersion(x, op.patch) : x), v);
}
function patchNote(n: Note, p: NotePatch, at: number): Note {
  const next = { ...n, versionId: p.versionId ?? n.versionId, body: p.body?.trim() || n.body, atMs: p.atMs ?? n.atMs, endMs: p.endMs !== undefined ? p.endMs : n.endMs, kind: p.kind ?? n.kind };
  if (next.endMs != null && next.endMs <= next.atMs) next.endMs = null;
  if (p.done === true) next.doneAt = n.doneAt ?? at;
  else if (p.done === false) Object.assign(next, { doneAt: null, doneVersionId: null });
  return next;
}
/** `add`: whether a note that's still waiting to be added belongs in this list. */
function showNotes(list: Note[], add: (n: Note) => boolean): Note[] {
  const out = new Map(list.map((n) => [n.id, n]));
  for (const op of ops) {
    if (op.kind === 'noteAdd') {
      if (!out.has(op.note.id) && add(op.note)) out.set(op.note.id, op.note);
    } else if (op.kind === 'noteDelete') out.delete(op.noteId);
    else if (op.kind === 'noteUpdate' && out.has(op.noteId)) out.set(op.noteId, patchNote(out.get(op.noteId)!, op.patch, op.at));
  }
  return [...out.values()];
}
const showNote = (id: string) => {
  const waiting = ops.find((o) => o.kind === 'noteAdd' && o.note.id === id);
  const n = notes.get(id) ?? (waiting?.kind === 'noteAdd' ? waiting.note : undefined);
  return n && showNotes([n], () => true)[0];
};

// ---------------------------------------------------------------- sending

async function deliver(op: Op): Promise<void> {
  const { send } = deps;
  switch (op.kind) {
    case 'track': {
      const patch = { ...op.patch };
      if (op.late && (patch.notesText !== undefined || patch.notesBullets !== undefined || patch.tagIds)) {
        // Someone may have changed it on another device meanwhile: add to what's there, don't replace it.
        const now = await send<Track>('GET', `/api/tracks/${op.trackId}`);
        const there = generalNotes(now);
        if (patch.notesText !== undefined) patch.notesText = mergeText(op.base.notesText ?? '', patch.notesText, there.text).slice(0, 20000);
        if (patch.notesBullets !== undefined) patch.notesBullets = mergeText(op.base.notesBullets ?? '', patch.notesBullets, there.bullets).slice(0, 20000);
        if (patch.tagIds) patch.tagIds = withTags(now.tagIds, op.base.tagIds, patch.tagIds);
      }
      const put = () => send<Track>('PATCH', `/api/tracks/${op.trackId}`, patch);
      const saved = await put().catch(async (e) => {
        if (!op.late || !(e instanceof ApiError) || e.code !== 'bad_tags') throw e;
        // One of the tags was deleted meanwhile.
        const { tags } = await send<{ tags: { id: string }[] }>('GET', '/api/library');
        patch.tagIds = patch.tagIds!.filter((id) => tags.some((t) => t.id === id));
        return put();
      });
      tracks.set(saved.id, saved);
      return;
    }
    case 'version': {
      const v = await send<TrackVersion>('PATCH', `/api/tracks/${op.trackId}/versions/${op.versionId}`, op.patch);
      versions.set(v.id, v);
      const t = tracks.get(op.trackId);
      if (t?.currentVersion?.id === v.id) tracks.set(t.id, { ...t, currentVersion: v });
      return;
    }
    case 'noteAdd': {
      const { id, trackId, versionId, atMs, endMs, kind, body, parentId, createdAt } = op.note;
      const n = await send<Note>('POST', '/api/notes', { id, trackId, versionId, atMs, endMs, kind, body, ...(parentId ? { parentId } : null), createdAt });
      notes.set(n.id, n);
      return;
    }
    case 'noteUpdate': {
      const n = await send<Note>('PATCH', `/api/notes/${op.noteId}`, op.patch);
      notes.set(n.id, n);
      return;
    }
    case 'noteDelete':
      await send<void>('DELETE', `/api/notes/${op.noteId}`);
      notes.delete(op.noteId);
  }
}

const settle = (id: string, how: (w: { ok: () => void; no: (e: unknown) => void }) => void) => {
  const list = waiters.get(id) ?? [];
  waiters.delete(id);
  list.forEach(how);
};
const drop = (op: Op) => {
  ops = ops.filter((o) => o.id !== op.id);
  changed();
};

/** No answer (or the server is having trouble): everything waits, and callers carry on. */
function wait(quiet = false) {
  const news = !quiet && !down && ops.some((o) => !o.late);
  down = true;
  ops = ops.map((o) => (o.late ? o : { ...o, late: true }));
  changed();
  for (const id of [...waiters.keys()]) settle(id, (w) => w.ok());
  if (news) deps.toast("Can't reach Pocket. Changes are saved here and sync later.");
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), Math.min(60_000, 4000 * 2 ** Math.min(failures++, 4)));
}

let syncedLate = false;
async function lane(user: string) {
  for (;;) {
    // The oldest one whose song or note isn't being sent already: edits to the same thing stay in order.
    const busy = new Set<string>();
    const op = ops.find((o) => {
      const free = !sending.has(o.id) && !busy.has(targetOf(o));
      busy.add(targetOf(o));
      return free;
    });
    if (!op) return;
    sending.add(op.id);
    try {
      await deliver(op);
      if (owner !== user) return;
      const was = down;
      up();
      syncedLate ||= !!op.late;
      drop(op);
      settle(op.id, (w) => w.ok());
      if (was) void flush(); // The rest can go out side by side again.
    } catch (e) {
      if (owner !== user) return;
      const status = e instanceof ApiError ? e.status : -1;
      if (status === 401) return wait(true); // Signed out; it's sent after signing in again.
      if (status === 0) return wait();
      if (status === 429 || status >= 500) {
        const tries = (op.tries ?? 0) + 1;
        if (tries < MAX_TRIES) {
          ops = ops.map((o) => (o.id === op.id ? { ...o, tries } : o));
          return wait();
        }
      }
      drop(op);
      // Whoever made the edit reports it. If they've moved on, say so here; a song or note that's been deleted needs no word.
      if (!waiters.has(op.id) && status !== 404) deps.toast("One of your offline changes couldn't be saved.");
      settle(op.id, (w) => w.no(e));
    } finally {
      sending.delete(op.id);
    }
  }
}
const up = () => {
  down = false;
  failures = 0;
  if (timer) clearTimeout(timer);
  timer = null;
};

let lanes = 0;
async function flush() {
  const user = owner;
  if (!user) return;
  // One edit finds out whether there's a connection before the rest follow.
  while (lanes < (down ? 1 : LANES) && lanes < ops.length) {
    lanes++;
    const probing = down;
    void lane(user).finally(() => {
      lanes--;
      if (lanes) return;
      if (syncedLate && !ops.some((o) => o.late)) {
        syncedLate = false;
        onSynced();
      }
    });
    if (probing) return;
  }
}

/** Writes an edit down and sends it. Resolves once it's saved, here or there; rejects if the server says no. */
function save(change: Change): Promise<void> {
  if (!owner) return Promise.reject(new ApiError(401, 'signed_out', 'Sign in first.'));
  const target = targetOf(change);
  // Added to the last edit of the same thing, unless that one is on its way already.
  const last = [...ops].reverse().find((o) => targetOf(o) === target);
  let op: Op = { ...change, id: uuid(), late: down || last?.late };
  if (last && !sending.has(last.id)) {
    if (last.kind === 'track' && change.kind === 'track') op = { ...last, patch: { ...last.patch, ...change.patch }, base: { ...change.base, ...last.base } };
    else if (last.kind === 'version' && change.kind === 'version') op = { ...last, patch: { ...last.patch, ...change.patch } };
    else if (last.kind === 'noteUpdate' && change.kind === 'noteUpdate') op = { ...last, patch: { ...last.patch, ...change.patch }, at: change.at };
  }
  if (change.kind === 'noteDelete') {
    for (const o of ops.filter((x) => targetOf(x) === target && x.kind === 'noteUpdate' && !sending.has(x.id))) {
      ops = ops.filter((x) => x !== o);
      settle(o.id, (w) => w.ok());
    }
  }
  ops = ops.some((o) => o.id === op.id) ? ops.map((o) => (o.id === op.id ? op : o)) : [...ops, op];
  changed();
  if (down) {
    // Nobody waits, but it may be back: ask now and then, not on every keystroke.
    if (!timer) timer = setTimeout(() => void flush(), 2000);
    return Promise.resolve();
  }
  const done = new Promise<void>((ok, no) => waiters.set(op.id, [...(waiters.get(op.id) ?? []), { ok, no }]));
  void flush();
  return done;
}

const gone = () => new ApiError(0, 'offline', "Can't reach Pocket. Check your connection.");

// ---------------------------------------------------------------- songs opened before, for reading offline

type Saved = { versions: TrackVersion[]; notes: Note[] };
const songKey = (id: string) => `pocket.song.${owner}.${id}`;
const listKey = () => `pocket.songs.${owner}`;
let keepSongs = 200;
let caching: Promise<unknown> = Promise.resolve();
function cache(trackId: string, part: Partial<Saved>) {
  const user = owner;
  caching = caching
    .then(async () => {
      if (!user || owner !== user) return;
      const { get, set, remove } = deps.store;
      const old = await get<Saved>(songKey(trackId));
      if (owner !== user) return;
      await set(songKey(trackId), { versions: [], notes: [], ...old, ...part });
      const list = (await get<string[]>(listKey())) ?? [];
      if (list[0] === trackId || owner !== user) return;
      const next = [trackId, ...list.filter((x) => x !== trackId)];
      await set(listKey(), next.slice(0, keepSongs));
      for (const x of next.slice(keepSongs)) await remove(songKey(x));
    })
    .catch(() => {}); // Storage is full: they just won't be there offline.
}

/** The server's answer (kept for later), or what was kept when it can't be reached. */
async function fetched<K extends keyof Saved>(trackId: string, part: K, ask: () => Promise<Saved[K]>): Promise<Saved[K]> {
  const kept = async () => (owner ? (await deps.store.get<Saved>(songKey(trackId)))?.[part] : undefined);
  const now = ask().then((list) => {
    cache(trackId, { [part]: list } as Partial<Saved>);
    return list;
  });
  try {
    // Known to be offline: don't sit out the time limit first.
    if (down) {
      const list = await kept();
      if (list?.length) {
        now.catch(() => {});
        return list;
      }
    }
    return await now;
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 0) throw e;
    const list = await kept();
    if (list?.length) return list;
    throw e;
  }
}

export const outbox = {
  connect(d: Deps, opts: { keepSongs?: number } = {}) {
    deps = d;
    keepSongs = opts.keepSongs ?? keepSongs;
  },
  /** Runs once edits that had to wait are all on the server. */
  setOnSynced: (fn: () => void) => void (onSynced = fn),

  async load(userId: string) {
    if (owner === userId) return;
    outbox.reset();
    await writing;
    const kept = (await deps.store.get<Op[]>(`pocket.outbox.${userId}`)) ?? [];
    owner = userId;
    ops = kept.map((o) => ({ ...o, late: true }));
    useOutbox.setState({ waiting: ops.length });
    void flush();
  },
  /** Signed out: what's waiting stays saved for that account. */
  reset() {
    owner = null;
    ops = [];
    up();
    for (const id of [...waiters.keys()]) settle(id, (w) => w.no(new ApiError(401, 'signed_out', 'Signed out.')));
    sending.clear();
    for (const m of [tracks, versions, notes]) m.clear();
    useOutbox.setState({ waiting: 0 });
    syncedLate = false;
  },
  /** The server answered something: if edits were waiting for that, now's the time. */
  reached() {
    if (down && ops.length) void flush();
    else if (down) up();
  },
  flush: () => void flush(),

  /** Remembers the server's copy and returns it with waiting edits applied. */
  track<T extends Track>(t: T): T {
    tracks.set(t.id, t);
    return showTrack(t) as T;
  },
  versions(list: TrackVersion[]): TrackVersion[] {
    for (const v of list) versions.set(v.id, v);
    return list.map(showVersion);
  },
  /** One song's notes. */
  notes(trackId: string, list: Note[]): Note[] {
    for (const n of list) notes.set(n.id, n);
    return showNotes(list, (n) => n.trackId === trackId).sort((a, b) => a.atMs - b.atMs);
  },
  todos(list: Note[]): Note[] {
    for (const n of list) notes.set(n.id, n);
    return outbox.shownTodos(list);
  },
  /** A list that's on screen already, brought up to date with edits that are waiting. */
  shownTodos: (list: Note[]) => showNotes(list, (n) => n.kind === 'todo').filter((n) => n.kind === 'todo'),
  fetchVersions: async (trackId: string, ask: () => Promise<TrackVersion[]>) => outbox.versions(await fetched(trackId, 'versions', ask)),
  async fetchNotes(trackId: string, ask: () => Promise<Note[]>) {
    try {
      return outbox.notes(trackId, await fetched(trackId, 'notes', ask));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 0) throw e;
      // Never opened here: the ones known from the to-do list, and any just written.
      return outbox.notes(trackId, [...notes.values()].filter((n) => n.trackId === trackId));
    }
  },

  async updateTrack(id: string, patch: TrackPatch): Promise<Track> {
    const known = tracks.get(id);
    const shown = known && showTrack(known);
    const had = shown && generalNotes(shown);
    const base = { ...(patch.notesText !== undefined ? { notesText: had?.text } : {}), ...(patch.notesBullets !== undefined ? { notesBullets: had?.bullets } : {}), ...(patch.tagIds ? { tagIds: shown?.tagIds } : {}) };
    await save({ kind: 'track', trackId: id, patch, base });
    const now = tracks.get(id);
    if (!now) throw gone();
    return showTrack(now);
  },
  async updateVersion(trackId: string, versionId: string, patch: VersionEdit): Promise<TrackVersion> {
    await save({ kind: 'version', trackId, versionId, patch });
    const current = tracks.get(trackId)?.currentVersion;
    const now = versions.get(versionId) ?? (current?.id === versionId ? current : undefined);
    if (!now) throw gone();
    return showVersion(now);
  },
  async addNote(input: NewNote): Promise<Note> {
    const note: Note = {
      id: uuid(),
      trackId: input.trackId,
      versionId: input.versionId,
      kind: input.kind ?? 'comment',
      atMs: input.atMs,
      endMs: input.endMs != null && input.endMs > input.atMs ? input.endMs : null,
      body: input.body.trim(),
      doneAt: null,
      doneVersionId: null,
      authorName: null,
      parentId: input.parentId ?? null,
      createdAt: Date.now(),
    };
    await save({ kind: 'noteAdd', note });
    return showNote(note.id) ?? note;
  },
  async updateNote(id: string, patch: NotePatch): Promise<Note> {
    await save({ kind: 'noteUpdate', noteId: id, patch, at: Date.now() });
    const now = showNote(id);
    if (!now) throw gone();
    return now;
  },
  deleteNote: (id: string) => save({ kind: 'noteDelete', noteId: id }),
};
