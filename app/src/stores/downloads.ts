import type { Track, TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { deleteDownload, downloadsSize, downloadVersion, offlineSupported, scanDownloads } from '@/lib/offline';
import { isLocalId } from '@/lib/localLibrary';
import { kv } from '@/lib/storage';
import { trackById, useLibrary } from './library';

export type StorageMode = 'offline' | 'cloud';
/**
 * Which tracks download without being asked. "new" = tracks whose current version was exported
 * after `since`, so a desktop back-catalog import (versions dated by file time) stays in the cloud.
 */
export type AutoDownload = 'all' | 'new' | 'off';

interface Prefs {
  auto: AutoDownload;
  since: number;
  modes: Record<string, StorageMode>;
}

/** Before the three-way choice the pref was a boolean. */
type StoredPrefs = Partial<Prefs> & { autoDownload?: boolean };

interface DownloadsState extends Prefs {
  supported: boolean;
  /** versionId → local URI */
  files: Record<string, string>;
  /** versionId → which song and version a downloaded file is, so an older mix can still play offline. */
  owners: Record<string, { trackId: string; version: TrackVersion }>;
  /** versionId → 0..1 while downloading */
  progress: Record<string, number>;
  failed: Record<string, string>;
  bytesUsed: number;

  init(): Promise<void>;
  modeFor(track: Track): StorageMode;
  setMode(trackId: string, mode: StorageMode): void;
  setAutoDownload(auto: AutoDownload): void;
  sync(): void;
  localUri(versionId: string | undefined): string | null;
  clearAll(): void;
  /** Delete every download and stop downloading by itself. */
  removeAll(): void;
  /** The newest version of a song that's on this device, when its current one isn't. */
  olderCopy(trackId: string): TrackVersion | null;
}

const PREFS_KEY = 'pocket.downloads.prefs';
const OWNERS_KEY = 'pocket.downloads.owners';
const CONCURRENCY = 2;

/** The version in the player. Its file isn't deleted under it (looping reads it again); that waits for the next song. */
let inUse: string | null = null;
const condemned = new Map<string, string>();
function remove(versionId: string, uri: string) {
  if (versionId === inUse) condemned.set(versionId, uri);
  else deleteDownload(uri);
}
export function setInUse(versionId: string | null) {
  inUse = versionId;
  const { files } = useDownloads.getState();
  for (const [id, uri] of condemned) {
    if (id === inUse) continue;
    condemned.delete(id);
    if (!files[id]) deleteDownload(uri); // unless it was downloaded again meanwhile
  }
}

const extOf = (filename: string) => (filename.split('.').pop() ?? 'audio').toLowerCase();

export const useDownloads = create<DownloadsState>((set, get) => {
  const active = new Map<string, AbortController>();
  let queue: { versionId: string; url: string; ext: string }[] = [];

  const savePrefs = () => {
    const { auto, since, modes } = get();
    void kv.set(PREFS_KEY, { auto, since, modes } satisfies Prefs);
  };

  const pump = () => {
    while (active.size < CONCURRENCY && queue.length) {
      const job = queue.shift()!;
      const ctrl = new AbortController();
      active.set(job.versionId, ctrl);
      set((s) => ({ progress: { ...s.progress, [job.versionId]: 0 } }));
      downloadVersion(
        job.url,
        job.versionId,
        job.ext,
        (f) => set((s) => ({ progress: { ...s.progress, [job.versionId]: f } })),
        ctrl.signal,
      )
        .then((uri) => {
          set((s) => ({ files: { ...s.files, [job.versionId]: uri }, bytesUsed: downloadsSize() }));
          get().sync(); // the version this one replaces can go now
        })
        .catch((e: Error) => {
          if (!ctrl.signal.aborted) set((s) => ({ failed: { ...s.failed, [job.versionId]: e.message } }));
        })
        .finally(() => {
          active.delete(job.versionId);
          set((s) => {
            const { [job.versionId]: _, ...progress } = s.progress;
            return { progress };
          });
          pump();
        });
    }
  };

  return {
    supported: offlineSupported,
    auto: 'new',
    since: Date.now(),
    modes: {},
    files: {},
    owners: {},
    progress: {},
    failed: {},
    bytesUsed: 0,

    async init() {
      if (!offlineSupported) return;
      const [p, owners] = await Promise.all([kv.get<StoredPrefs>(PREFS_KEY), kv.get<DownloadsState['owners']>(OWNERS_KEY)]);
      const auto: AutoDownload = p?.auto ?? (p?.autoDownload === false ? 'off' : p ? 'all' : 'new');
      set({ auto, since: p?.since ?? Date.now(), modes: p?.modes ?? {}, owners: owners ?? {}, files: scanDownloads(), bytesUsed: downloadsSize() });
      if (!p?.auto) savePrefs();
    },

    modeFor(track) {
      const { modes, auto, since } = get();
      const picked = modes[track.id];
      if (picked) return picked;
      // Stems only download when asked for.
      if (track.parentId) return 'cloud';
      if (auto === 'all') return 'offline';
      if (auto === 'new' && (track.currentVersion?.createdAt ?? 0) >= since) return 'offline';
      return 'cloud';
    },

    setMode(trackId, mode) {
      // Asking for a download again also retries one that failed earlier.
      const vid = trackById(trackId)?.currentVersion?.id;
      set((s) => {
        const failed = { ...s.failed };
        if (mode === 'offline' && vid) delete failed[vid];
        return { modes: { ...s.modes, [trackId]: mode }, failed };
      });
      savePrefs();
      get().sync();
    },

    setAutoDownload(auto) {
      const was = get();
      if (auto === was.auto) return;
      const modes = { ...was.modes };
      // "New exports" counts from now on. What "Everything" already brought here stays, instead of vanishing at once.
      if (auto === 'new' && was.auto === 'all') {
        for (const t of useLibrary.getState().tracks) if (!modes[t.id] && t.currentVersion && was.files[t.currentVersion.id]) modes[t.id] = 'offline';
      }
      set({ auto, since: Date.now(), modes });
      savePrefs();
      get().sync();
    },

    /** Reconcile local files with the library: fetch what's wanted, delete what isn't. */
    sync() {
      if (!offlineSupported) return;
      const { tracks, stems } = useLibrary.getState();
      const wanted = new Map<string, { url: string; ext: string }>();
      for (const t of [...tracks, ...stems]) {
        if (isLocalId(t.id)) continue; // already here, and nowhere else
        const v = t.currentVersion;
        if (v && get().modeFor(t) === 'offline') wanted.set(v.id, { url: v.url, ext: extOf(v.filename) });
      }
      const { files, failed } = get();
      const owners = { ...get().owners };
      for (const t of [...tracks, ...stems]) if (t.currentVersion && files[t.currentVersion.id]) owners[t.currentVersion.id] = { trackId: t.id, version: t.currentVersion };

      // Remove files that are no longer wanted (cloud-only, deleted, or superseded versions).
      const keep: Record<string, string> = {};
      for (const [vid, uri] of Object.entries(files)) {
        // An older version stays until the new one is here: losing the connection now mustn't leave you with neither.
        const song = owners[vid] && trackById(owners[vid].trackId);
        const waiting = song?.currentVersion && wanted.has(song.currentVersion.id) && !files[song.currentVersion.id];
        if (wanted.has(vid) || waiting) keep[vid] = uri;
        else remove(vid, uri);
      }
      for (const vid of Object.keys(owners)) if (!keep[vid]) delete owners[vid];
      void kv.set(OWNERS_KEY, owners);
      for (const [vid, ctrl] of active) if (!wanted.has(vid)) ctrl.abort();

      queue = [...wanted.entries()]
        .filter(([vid]) => !keep[vid] && !active.has(vid) && !failed[vid])
        .map(([versionId, j]) => ({ versionId, ...j }));
      set({ files: keep, owners, bytesUsed: downloadsSize() });
      pump();
    },

    localUri(versionId) {
      return versionId ? get().files[versionId] ?? null : null;
    },

    clearAll() {
      for (const ctrl of active.values()) ctrl.abort();
      queue = [];
      for (const [vid, uri] of Object.entries(get().files)) remove(vid, uri);
      set({ files: {}, owners: {}, progress: {}, failed: {}, bytesUsed: 0 });
      void kv.remove(OWNERS_KEY);
    },

    removeAll() {
      set({ auto: 'off', since: Date.now(), modes: {} });
      savePrefs();
      get().clearAll();
    },

    olderCopy(trackId) {
      const { owners, files } = get();
      return (
        Object.values(owners)
          .filter((o) => o.trackId === trackId && files[o.version.id])
          .map((o) => o.version)
          .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null
      );
    },
  };
});
