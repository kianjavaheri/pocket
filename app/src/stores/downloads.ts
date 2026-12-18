import type { Track } from '@shared/types';
import { create } from 'zustand';

import { deleteDownload, downloadsSize, downloadVersion, offlineSupported, scanDownloads } from '@/lib/offline';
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
}

const PREFS_KEY = 'pocket.downloads.prefs';
const CONCURRENCY = 2;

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
    progress: {},
    failed: {},
    bytesUsed: 0,

    async init() {
      if (!offlineSupported) return;
      const p = await kv.get<StoredPrefs>(PREFS_KEY);
      const auto: AutoDownload = p?.auto ?? (p?.autoDownload === false ? 'off' : p ? 'all' : 'new');
      set({ auto, since: p?.since ?? Date.now(), modes: p?.modes ?? {}, files: scanDownloads(), bytesUsed: downloadsSize() });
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
      if (auto === get().auto) return;
      set({ auto, since: Date.now() });
      savePrefs();
      get().sync();
    },

    /** Reconcile local files with the library: fetch what's wanted, delete what isn't. */
    sync() {
      if (!offlineSupported) return;
      const { tracks, stems } = useLibrary.getState();
      const wanted = new Map<string, { url: string; ext: string }>();
      for (const t of [...tracks, ...stems]) {
        const v = t.currentVersion;
        if (v && get().modeFor(t) === 'offline') wanted.set(v.id, { url: v.url, ext: extOf(v.filename) });
      }
      const { files, failed } = get();

      // Remove files that are no longer wanted (cloud-only, deleted, or superseded versions).
      const keep: Record<string, string> = {};
      for (const [vid, uri] of Object.entries(files)) {
        if (wanted.has(vid)) keep[vid] = uri;
        else deleteDownload(uri);
      }
      for (const [vid, ctrl] of active) if (!wanted.has(vid)) ctrl.abort();

      queue = [...wanted.entries()]
        .filter(([vid]) => !keep[vid] && !active.has(vid) && !failed[vid])
        .map(([versionId, j]) => ({ versionId, ...j }));
      set({ files: keep, bytesUsed: downloadsSize() });
      pump();
    },

    localUri(versionId) {
      return versionId ? get().files[versionId] ?? null : null;
    },

    clearAll() {
      for (const ctrl of active.values()) ctrl.abort();
      queue = [];
      for (const uri of Object.values(get().files)) deleteDownload(uri);
      set({ files: {}, progress: {}, failed: {}, bytesUsed: 0 });
    },
  };
});
