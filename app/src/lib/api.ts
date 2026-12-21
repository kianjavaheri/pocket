import type {
  AudioAnalysis,
  AuthResponse,
  Collection,
  CompleteUploadRequest,
  UploadCheckRequest,
  UploadCheckResponse,
  CompleteUploadResponse,
  CreateUploadRequest,
  CreateUploadResponse,
  Library,
  Note,
  NoteKind,
  NotesStyle,
  Share,
  ShareSettings,
  Tag,
  Track,
  TrackStatus,
  TrackVersion,
  User,
} from '@shared/types';
// WinterCG fetch on native (supports binary bodies + streaming); plain browser fetch on web.
import { fetch } from 'expo/fetch';

/** Fields PATCH /api/tracks/:id changes. Song details take "" (or null) to clear. */
export interface TrackPatch {
  title?: string;
  tagIds?: string[];
  notes?: string;
  notesStyle?: NotesStyle;
  status?: TrackStatus | 'auto';
  artist?: string | null;
  album?: string | null;
  genre?: string | null;
  year?: number | null;
}

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'https://pocket.kianjavaheri911.workers.dev').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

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

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init: { body?: Blob | Uint8Array; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...authHeader(), 'x-pocket-client': CLIENT_ID, ...init.headers };
  let payload: string | Blob | Uint8Array | undefined = init.body;
  if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  let res: Awaited<ReturnType<typeof fetch>>;
  try {
    res = await fetch(API_URL + path, { method, headers, body: payload as string });
  } catch {
    throw new ApiError(0, 'offline', "Can't reach Pocket. Check your connection.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && authToken) onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? `Request failed (${res.status})`);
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
}

export const api = {
  signup: (email: string, password: string, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/signup', { email, password, deviceName }),
  login: (email: string, password: string, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/login', { email, password, deviceName }),
  apple: (identityToken: string, displayName: string | undefined, deviceName: string) =>
    request<AuthResponse>('POST', '/api/auth/apple', { identityToken, displayName, deviceName }),
  me: () => request<User>('GET', '/api/me'),
  updateMe: (displayName: string) => request<User>('PATCH', '/api/me', { displayName }),
  logout: () => request<void>('POST', '/api/me/logout'),

  library: () => request<Library>('GET', '/api/library'),

  track: (id: string) => request<Track>('GET', `/api/tracks/${id}`),
  updateTrack: (id: string, patch: TrackPatch) => request<Track>('PATCH', `/api/tracks/${id}`, patch),
  deleteTrack: (id: string) => request<void>('DELETE', `/api/tracks/${id}`),
  versions: (id: string) => request<TrackVersion[]>('GET', `/api/tracks/${id}/versions`),
  setCurrentVersion: (id: string, versionId: string) => request<Track>('POST', `/api/tracks/${id}/current`, { versionId }),
  deleteVersion: (id: string, versionId: string) => request<Track | undefined>('DELETE', `/api/tracks/${id}/versions/${versionId}`),
  patchVersion: (id: string, versionId: string, patch: VersionPatch) =>
    request<TrackVersion>('PATCH', `/api/tracks/${id}/versions/${versionId}`, patch),
  uploadCover: (id: string, body: Blob | Uint8Array, contentType: string) =>
    request<Track>('PUT', `/api/tracks/${id}/cover`, undefined, { body, headers: { 'content-type': contentType } }),
  removeCover: (id: string) => request<Track>('DELETE', `/api/tracks/${id}/cover`),

  createUpload: (req: CreateUploadRequest) => request<CreateUploadResponse>('POST', '/api/uploads', req),
  completeUpload: (versionId: string, req: CompleteUploadRequest) => request<CompleteUploadResponse>('POST', `/api/uploads/${versionId}/complete`, req),
  cancelUpload: (versionId: string) => request<void>('DELETE', `/api/uploads/${versionId}`),
  checkUploads: (req: UploadCheckRequest) => request<UploadCheckResponse>('POST', '/api/uploads/check', req),
  partUrl: (versionId: string, partNumber: number) => `${API_URL}/api/uploads/${versionId}/parts/${partNumber}`,

  createTag: (name: string, color: string) => request<Tag>('POST', '/api/tags', { name, color }),
  updateTag: (id: string, patch: { name?: string; color?: string }) => request<Tag>('PATCH', `/api/tags/${id}`, patch),
  deleteTag: (id: string) => request<void>('DELETE', `/api/tags/${id}`),


  notes: (trackId: string) => request<Note[]>('GET', `/api/notes?trackId=${encodeURIComponent(trackId)}`),
  /** Every open to-do across the library, plus ones finished in the last two weeks. */
  todos: () => request<Note[]>('GET', '/api/notes?kind=todo'),
  addNote: (input: { trackId: string; versionId: string | null; atMs: number; endMs?: number | null; kind?: NoteKind; body: string }) =>
    request<Note>('POST', '/api/notes', input),
  updateNote: (id: string, patch: { body?: string; atMs?: number; endMs?: number | null; kind?: NoteKind; done?: boolean }) =>
    request<Note>('PATCH', `/api/notes/${id}`, patch),
  deleteNote: (id: string) => request<void>('DELETE', `/api/notes/${id}`),

  /** File under a song as a stem, or null for "its own song". Undefined when it was folded into a stem of the same name. */
  setTrackParent: (id: string, parentId: string | null) => request<Track | undefined>('PATCH', `/api/tracks/${id}`, { parentId }),
  /** Fold a track into another song as one of its versions (optionally renaming the song); returns that song. */
  mergeAsVersion: (id: string, songId: string, title?: string) =>
    request<Track>('PATCH', `/api/tracks/${id}`, title ? { versionOf: songId, title } : { versionOf: songId }),

  createCollection: (name: string, trackIds: string[] = []) => request<Collection>('POST', '/api/packs', { name, trackIds }),
  updateCollection: (id: string, patch: { name?: string; description?: string; trackIds?: string[] }) =>
    request<Collection>('PATCH', `/api/packs/${id}`, patch),
  deleteCollection: (id: string) => request<void>('DELETE', `/api/packs/${id}`),

  createShare: (targetId: string, settings: ShareSettings = {}, kind: 'track' | 'pack' = 'track') =>
    request<Share>('POST', '/api/shares', { kind, targetId, ...settings }),
  updateShare: (token: string, settings: ShareSettings) => request<Share>('PATCH', `/api/shares/${token}`, settings),
  shares: () => request<Share[]>('GET', '/api/shares'),
  revokeShare: (token: string) => request<void>('DELETE', `/api/shares/${token}`),
};
