import type {
  AuthResponse,
  CompleteUploadRequest,
  CreateUploadRequest,
  CreateUploadResponse,
  Library,
  Note,
  Share,
  Tag,
  Track,
  TrackVersion,
  User,
} from '@shared/types';
// WinterCG fetch on native (supports binary bodies + streaming); plain browser fetch on web.
import { fetch } from 'expo/fetch';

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
  updateTrack: (id: string, patch: { title?: string; tagIds?: string[] }) => request<Track>('PATCH', `/api/tracks/${id}`, patch),
  deleteTrack: (id: string) => request<void>('DELETE', `/api/tracks/${id}`),
  versions: (id: string) => request<TrackVersion[]>('GET', `/api/tracks/${id}/versions`),
  setCurrentVersion: (id: string, versionId: string) => request<Track>('POST', `/api/tracks/${id}/current`, { versionId }),
  deleteVersion: (id: string, versionId: string) => request<Track | undefined>('DELETE', `/api/tracks/${id}/versions/${versionId}`),
  patchVersion: (id: string, versionId: string, patch: { durationMs?: number | null; peaks?: number[] | null }) =>
    request<TrackVersion>('PATCH', `/api/tracks/${id}/versions/${versionId}`, patch),
  uploadCover: (id: string, body: Blob | Uint8Array, contentType: string) =>
    request<Track>('PUT', `/api/tracks/${id}/cover`, undefined, { body, headers: { 'content-type': contentType } }),
  removeCover: (id: string) => request<Track>('DELETE', `/api/tracks/${id}/cover`),

  createUpload: (req: CreateUploadRequest) => request<CreateUploadResponse>('POST', '/api/uploads', req),
  completeUpload: (versionId: string, req: CompleteUploadRequest) => request<Track>('POST', `/api/uploads/${versionId}/complete`, req),
  cancelUpload: (versionId: string) => request<void>('DELETE', `/api/uploads/${versionId}`),
  partUrl: (versionId: string, partNumber: number) => `${API_URL}/api/uploads/${versionId}/parts/${partNumber}`,

  createTag: (name: string, color: string) => request<Tag>('POST', '/api/tags', { name, color }),
  updateTag: (id: string, patch: { name?: string; color?: string }) => request<Tag>('PATCH', `/api/tags/${id}`, patch),
  deleteTag: (id: string) => request<void>('DELETE', `/api/tags/${id}`),


  notes: (trackId: string) => request<Note[]>('GET', `/api/notes?trackId=${encodeURIComponent(trackId)}`),
  addNote: (trackId: string, versionId: string | null, atMs: number, body: string) =>
    request<Note>('POST', '/api/notes', { trackId, versionId, atMs, body }),
  updateNote: (id: string, patch: { body?: string; atMs?: number }) => request<Note>('PATCH', `/api/notes/${id}`, patch),
  deleteNote: (id: string) => request<void>('DELETE', `/api/notes/${id}`),

  createShare: (targetId: string) => request<Share>('POST', '/api/shares', { kind: 'track', targetId }),
  shares: () => request<Share[]>('GET', '/api/shares'),
  revokeShare: (token: string) => request<void>('DELETE', `/api/shares/${token}`),
};
