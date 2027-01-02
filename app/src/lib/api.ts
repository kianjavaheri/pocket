import type {
  AudioAnalysis,
  AuthResponse,
  BarInfo,
  Collection,
  CommentNews,
  DeviceSong,
  CompleteUploadRequest,
  UploadCheckRequest,
  UploadCheckResponse,
  CompleteUploadResponse,
  CreateUploadRequest,
  CreateUploadResponse,
  FolderMap,
  FolderRoot,
  Library,
  Note,
  NotesStyle,
  ProjectRef,
  ProjectSourceRef,
  Share,
  ShareSettings,
  SplitVersionResponse,
  Tag,
  Track,
  TrackStatus,
  TrackVersion,
  TrashItem,
  StorageUse,
  User,
  VersionFlare,
} from '@shared/types';
// WinterCG fetch on native (supports binary bodies + streaming); plain browser fetch on web.
import { fetch } from 'expo/fetch';

import { ApiError } from './apiError';
import { Platform } from 'react-native';

import { ui } from '@/stores/ui';
import { isLocalId, local } from './localLibrary';
import { type NewNote, type NotePatch, outbox } from './outbox';
import { kv } from './storage';
import { whoAmI } from './whoAmI';

/** Fields PATCH /api/tracks/:id changes. Song details take "" (or null) to clear. */
export interface TrackPatch {
  title?: string;
  tagIds?: string[];
  notesText?: string;
  notesBullets?: string;
  notesStyle?: NotesStyle;
  status?: TrackStatus | 'auto';
  artist?: string | null;
  album?: string | null;
  genre?: string | null;
  year?: number | null;
  /** Names separated by commas. */
  producer?: string | null;
  /** The same. */
  vocalist?: string | null;
  samples?: string | null;
  /** Null: not a favorite. */
  favoriteAt?: number | null;
}

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'https://pocket.kianjavaheri911.workers.dev').replace(/\/$/, '');

export { ApiError };

let authToken: string | null = null;

/** Identifies this running app to the live-sync hub so it isn't pinged about its own changes. */
export const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export const getAuthToken = () => authToken;

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export function authHeader(): Record<string, string> {
  return authToken ? { authorization: `Bearer ${authToken}` } : {};
}

const offline = () => new ApiError(0, 'offline', "Can't reach Pocket. Check your connection.");

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init: { body?: Blob | Uint8Array; headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<T> {
  if (Platform.OS === 'web' && globalThis.navigator?.onLine === false) throw offline();
  const headers: Record<string, string> = { ...authHeader(), 'x-pocket-client': CLIENT_ID, 'x-pocket-knows': 'no-status', ...init.headers };
  let payload: string | Blob | Uint8Array | undefined = init.body;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  let res: Awaited<ReturnType<typeof fetch>>;
  let data = null;
  // The phone's fetch has no time limit of its own: one stalled request would hold up syncing for good.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30_000);
  try {
    res = await fetch(API_URL + path, { method, headers, body: payload as string, signal: ctrl.signal });
    if (res.status === 204) return undefined as T;
    data = await res.json().catch(() => null);
    if (ctrl.signal.aborted) throw new Error('timed out');
  } catch {
    throw offline();
  } finally {
    clearTimeout(timer);
  }
  outbox.reached();
  if (!res.ok) {
    if (res.status === 401 && authToken) onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? `Request failed (${res.status})`, data);
  }
  return data as T;
}

export interface VersionPatch {
  durationMs?: number | null;
  peaks?: number[] | null;
  /** Measured features; never overwrites a BPM/key the user typed in. */
  analysis?: AudioAnalysis;
  /** Typed by the user (null clears it back to detected). */
  bpm?: number | null;
  key?: string | null;
  /** Where its bars and sections are, set by the user (null: read them from the file again). */
  bars?: BarInfo | null;
  /** The same, read from the file; never overwrites what's there. */
  fileBars?: BarInfo;
  /** What the owner calls it, instead of "v6" and the file's name (null clears it). */
  label?: string | null;
  name?: string | null;
  /** A stem's file: the version of the song it was made for. */
  madeFor?: string | null;
  /** All of them (see VERSION_FLARES). */
  flares?: VersionFlare[];
}

// Edits go through the outbox, so they aren't lost without a connection. They give up on a stalled one sooner.
outbox.connect(
  { send: (method, path, body) => request(method, path, body, { timeoutMs: 10_000 }), store: kv, toast: (m) => ui.toast(m) },
  { keepSongs: Platform.OS === 'web' ? 40 : 300 },
);
if (Platform.OS === 'web') globalThis.window?.addEventListener?.('online', () => outbox.flush());

/** A song as the server has it, with edits still on their way to it applied. */
const song = <T extends Track | undefined>(p: Promise<T>) => p.then((t) => (t ? outbox.track(t) : t) as T);

/** Straight to the server, failing if it can't be reached. For work that must be finished before the next step. */
export const direct = {
  updateTrack: (id: string, patch: TrackPatch) => song(request<Track>('PATCH', `/api/tracks/${id}`, patch)),
  patchVersion: (id: string, versionId: string, patch: VersionPatch) => request<TrackVersion>('PATCH', `/api/tracks/${id}/versions/${versionId}`, patch),
  addNote: (input: NewNote) => request<Note>('POST', '/api/notes', input),
  updateNote: (id: string, patch: NotePatch) => request<Note>('PATCH', `/api/notes/${id}`, patch),
};

const refuse = (message: string) => () => Promise.reject(new ApiError(400, 'local_only', message));
const notHere = refuse('That song is only on this device. Upload it to the cloud first.');

/** Everything in it, the songs that are only on a device included. */
const whole = (c: Collection): Collection => ({ ...c, trackIds: c.order ?? c.trackIds });
/** Enough about a song for the other devices to show it in a collection. */
export const aboutSong = (t: Track) => ({ id: t.id, title: t.title.trim().slice(0, 200).trim() || 'Untitled', artist: t.artist?.trim().slice(0, 200).trim() || null, durationMs: t.currentVersion?.durationMs != null ? Math.round(t.currentVersion.durationMs) : null });
export const nameForOthers = (name: string) => name.trim().slice(0, 60).trim() || 'Pocket';
const fromHere = async () => whoAmI().then((me) => ({ deviceId: me.id, deviceName: nameForOthers(me.name) }));
/** What a collection is made of, for the server. */
async function contents(ids: string[]) {
  const here = ids.some(isLocalId) ? local.tracks().filter((t) => ids.includes(t.id)) : [];
  return { order: ids, ...(here.length ? { songs: { ...(await fromHere()), list: here.map(aboutSong) } } : {}) };
}

export const api = {
  signup: (email: string, password: string, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/signup', { email, password, deviceName }),
  login: (email: string, password: string, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/login', { email, password, deviceName }),
  apple: (identityToken: string, displayName: string | undefined, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/apple', { identityToken, displayName, deviceName }),
  me: () => request<User>('GET', '/api/me'),
  /** To the byte: old versions, stems, covers and Recently deleted too. */
  storage: () => request<StorageUse>('GET', '/api/me/storage'),
  updateMe: (displayName: string) => request<User>('PATCH', '/api/me', { displayName }),
  /** Proven with the current password or a fresh Apple token. Signs out every other device. */
  setPassword: (p: { currentPassword?: string; identityToken?: string; password: string }) => request<User>('POST', '/api/me/password', p),
  /** Gone for good, with everything in it. Proven the same way. */
  deleteAccount: (p: { currentPassword?: string; identityToken?: string }) => request<void>('POST', '/api/me/delete', p, { timeoutMs: 120_000 }),
  sendConfirmCode: () => request<{ ok: true }>('POST', '/api/me/confirm/send'),
  confirmEmail: (code: string) => request<User>('POST', '/api/me/confirm', { code }),
  forgotPassword: (email: string) => request<{ ok: true }>('POST', '/api/auth/forgot', { email }),
  resetPassword: (email: string, code: string, password: string, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/reset', { email, code, password, deviceName }),
  logout: () => request<void>('POST', '/api/me/logout', undefined, { timeoutMs: 5000 }),

  async library() {
    const lib = await request<Library>('GET', '/api/library');
    return { ...lib, tracks: lib.tracks.map(outbox.track), packs: lib.packs.map(whole), deviceSongs: lib.deviceSongs ?? [] };
  },

  // Songs kept only on this device ("local-" ids) are answered here, without the server.
  track: (id: string) => isLocalId(id) ? local.track(id) : song(request<Track>('GET', `/api/tracks/${id}`)),
  updateTrack: (id: string, patch: TrackPatch) => isLocalId(id) ? local.update(id, patch) : outbox.updateTrack(id, patch),
  /** To Recently deleted, or gone right away with `forever`. */
  deleteTrack: (id: string, forever = false) => isLocalId(id) ? local.remove(id) : request<void>('DELETE', `/api/tracks/${id}${forever ? '?forever=1' : ''}`),
  versions: (id: string) => isLocalId(id) ? local.versions(id) : outbox.fetchVersions(id, () => request<TrackVersion[]>('GET', `/api/tracks/${id}/versions`)),
  /** Every file of every stem of a song. */
  stemFiles: (id: string) => isLocalId(id) ? local.stemFiles(id) : request<TrackVersion[]>('GET', `/api/tracks/${id}/stems`),
  setCurrentVersion: (id: string, versionId: string) => isLocalId(id) ? local.setCurrent(id, versionId) : song(request<Track>('POST', `/api/tracks/${id}/current`, { versionId })),
  deleteVersion: (id: string, versionId: string) => isLocalId(id) ? local.deleteVersion(id, versionId) : song(request<Track | undefined>('DELETE', `/api/tracks/${id}/versions/${versionId}`)),
  patchVersion(id: string, versionId: string, patch: VersionPatch) {
    if (isLocalId(id)) return local.patchVersion(id, versionId, patch);
    // Measurements aren't worth keeping for later: any device can make them again.
    const { durationMs, peaks, analysis, fileBars, ...typed } = patch;
    const measured = [durationMs, peaks, analysis, fileBars].some((x) => x !== undefined);
    return measured ? direct.patchVersion(id, versionId, patch) : outbox.updateVersion(id, versionId, typed);
  },
  uploadCover: (id: string, body: Blob | Uint8Array, contentType: string) =>
    isLocalId(id) ? local.setCover(id, body, contentType) : song(request<Track>('PUT', `/api/tracks/${id}/cover`, undefined, { body, headers: { 'content-type': contentType }, timeoutMs: 120_000 })),
  removeCover: (id: string) => isLocalId(id) ? local.removeCover(id) : song(request<Track>('DELETE', `/api/tracks/${id}/cover`)),

  // The editor's projects (components/editor/projectSync.ts).
  projects: () => request<ProjectRef[]>('GET', '/api/projects'),
  project: (id: string) => request<{ rev: number; mark: string; data: unknown }>('GET', `/api/projects/${id}`),
  /** `missing`: these files have to be sent first. `changed`: another device was faster. */
  putProject: (id: string, req: { base: number; mark: string; data: string; sources: ProjectSourceRef[] }) =>
    request<{ rev: number }>('PUT', `/api/projects/${id}`, req).catch((e: unknown): { missing: string[] } | { changed: true } => {
      if (e instanceof ApiError && e.code === 'files_missing') return { missing: (e.data as { missing: string[] }).missing };
      if (e instanceof ApiError && e.code === 'changed') return { changed: true };
      throw e;
    }),
  deleteProject: (id: string) => request<void>('DELETE', `/api/projects/${id}`),
  startProjectFile: (id: string, sizeBytes: number) => request<{ ready: boolean; partSize: number; partCount: number }>('POST', '/api/project-files', { id, sizeBytes }),
  projectPartUrl: (id: string, n: number) => `${API_URL}/api/project-files/${id}/parts/${n}`,
  finishProjectFile: (id: string, parts: { partNumber: number; etag: string }[]) => request<void>('POST', `/api/project-files/${id}/complete`, { parts }, { timeoutMs: 120_000 }),
  projectFile: (id: string) => request<{ url: string }>('GET', `/api/project-files/${id}`),
  createUpload: (req: CreateUploadRequest) => request<CreateUploadResponse>('POST', '/api/uploads', req),
  completeUpload: (versionId: string, req: CompleteUploadRequest) => song(request<CompleteUploadResponse>('POST', `/api/uploads/${versionId}/complete`, req, { timeoutMs: 120_000 })),
  cancelUpload: (versionId: string) => request<void>('DELETE', `/api/uploads/${versionId}`),
  checkUploads: (req: UploadCheckRequest) => request<UploadCheckResponse>('POST', '/api/uploads/check', req),
  partUrl: (versionId: string, partNumber: number) => `${API_URL}/api/uploads/${versionId}/parts/${partNumber}`,

  /** Recently deleted: songs and versions, here and in the cloud. */
  cloudTrash: () => request<TrashItem[]>('GET', '/api/trash'),
  /** `id`: the deleted song's or version's. Returns the song that's back. */
  restore: (id: string) => isLocalId(id) ? local.restore(id) : song(request<Track>('POST', `/api/trash/${id}/restore`)),
  deleteForever: (id: string) => isLocalId(id) ? local.purge({ id }) : request<void>('DELETE', `/api/trash/${id}`),
  emptyCloudTrash: () => request<void>('DELETE', '/api/trash'),

  createTag: (name: string, color: string) => request<Tag>('POST', '/api/tags', { name, color }),
  updateTag: (id: string, patch: { name?: string; color?: string }) => request<Tag>('PATCH', `/api/tags/${id}`, patch),
  deleteTag: (id: string) => request<void>('DELETE', `/api/tags/${id}`),

  notes: (trackId: string) => isLocalId(trackId) ? local.notes(trackId) : outbox.fetchNotes(trackId, () => request<Note[]>('GET', `/api/notes?trackId=${encodeURIComponent(trackId)}`)),
  /** Every open to-do across the cloud library, plus ones finished in the last two weeks. */
  folders: () => request<FolderMap[]>('GET', '/api/folders'),
  tellFolders: async (roots: FolderRoot[]) => request<void>('PUT', '/api/folders', { ...(await fromHere()), roots }),
  comments: () => request<CommentNews>('GET', '/api/notes/comments'),
  commentsSeen: (at: number) => request<void>('POST', '/api/notes/comments/seen', { at }),
  todos: () => request<Note[]>('GET', '/api/notes?kind=todo').then(outbox.todos),
  addNote: (input: NewNote) => (isLocalId(input.trackId) ? local.addNote(input) : outbox.addNote(input)),
  updateNote: (id: string, patch: NotePatch) => (isLocalId(id) ? local.updateNote(id, patch) : outbox.updateNote(id, patch)),
  deleteNote: (id: string) => (isLocalId(id) ? local.deleteNote(id) : outbox.deleteNote(id)),

  /** File under a song as a stem, or null for "its own song". Undefined when it was folded into a stem of the same name. */
  setTrackParent: (id: string, parentId: string | null) =>
    isLocalId(id) ? local.setParent(id, parentId) : isLocalId(parentId) ? notHere() : song(request<Track | undefined>('PATCH', `/api/tracks/${id}`, { parentId })),
  /** Fold a track into another song as one of its versions (optionally renaming the song); returns that song. */
  mergeAsVersion: (id: string, songId: string, title?: string) =>
    isLocalId(id) ? local.merge(id, songId, title) : isLocalId(songId) ? notHere() : song(request<Track>('PATCH', `/api/tracks/${id}`, title ? { versionOf: songId, title } : { versionOf: songId })),

  /** Take one version out of its song: as a stem of it, or as its own song. */
  async splitVersion(id: string, versionId: string, as: 'stem' | 'song'): Promise<SplitVersionResponse> {
    if (isLocalId(id)) return local.split(id, versionId, as);
    const r = await request<SplitVersionResponse>('POST', `/api/tracks/${id}/versions/${versionId}/split`, { as });
    return { from: outbox.track(r.from), made: r.made && outbox.track(r.made) };
  },

  createCollection: async (name: string, trackIds: string[] = []) => whole(await request<Collection>('POST', '/api/packs', { name, ...(await contents(trackIds)) })),
  updateCollection: async (id: string, { trackIds, ...patch }: { name?: string; description?: string; trackIds?: string[] }) =>
    whole(await request<Collection>('PATCH', `/api/packs/${id}`, { ...patch, ...(trackIds ? await contents(trackIds) : {}) })),
  /** Songs of this device that are in collections: what they're called now, or that they were deleted here. */
  tellDeviceSongs: async (songs: (Pick<DeviceSong, 'id' | 'title' | 'artist' | 'durationMs'> & { hidden?: boolean })[]) => request<void>('PUT', '/api/device-songs', { ...(await fromHere()), songs }),
  /** `to` takes the places `from` has in collections. `song`: about `to`, when that's only on this device. */
  replaceInCollections: async (from: string, to: string, song?: Track) =>
    (await request<{ packs: Collection[] }>('POST', '/api/device-songs/replace', { from, to, ...(song ? { song: { ...aboutSong(song), ...(await fromHere()) } } : {}) })).packs.map(whole),
  uploadCollectionCover: async (id: string, body: Blob | Uint8Array, contentType: string) =>
    whole(await request<Collection>('PUT', `/api/packs/${id}/cover`, undefined, { body, headers: { 'content-type': contentType }, timeoutMs: 120_000 })),
  removeCollectionCover: async (id: string) => whole(await request<Collection>('DELETE', `/api/packs/${id}/cover`)),
  deleteCollection: (id: string) => request<void>('DELETE', `/api/packs/${id}`),

  createShare: (targetId: string, settings: ShareSettings = {}, kind: 'track' | 'pack' = 'track', /** Two versions to compare: a link of its own. */ ab?: [string, string]) =>
    request<Share>('POST', '/api/shares', { kind, targetId, ...settings, ab }),
  updateShare: (token: string, settings: ShareSettings) => request<Share>('PATCH', `/api/shares/${token}`, settings),
  shares: () => request<Share[]>('GET', '/api/shares'),
  revokeShare: (token: string) => request<void>('DELETE', `/api/shares/${token}`),
};
