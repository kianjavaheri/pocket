import type { Track } from '@shared/types';
import { create } from 'zustand';

import { deleteDownload, downloadsSize, downloadVersion, offlineSupported, scanDownloads } from '@/lib/offline';
import { kv } from '@/lib/storage';
import { useLibrary } from './library';

export type StorageMode = 'offline' | 'cloud';

interface Prefs {
  autoDownload: boolean;
  modes: Record<string, StorageMode>;
}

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
  setAutoDownload(on: boolean): void;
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
    const { autoDownload, modes } = get();
    void kv.set(PREFS_KEY, { autoDownload, modes } satisfies Prefs);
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
    autoDownload: true,
    modes: {},
    files: {},
    progress: {},
    failed: {},
    bytesUsed: 0,

    async init() {
      if (!offlineSupported) return;
      const prefs = await kv.get<Prefs>(PREFS_KEY);
      set({ ...(prefs ?? {}), files: scanDownloads(), bytesUsed: downloadsSize() });
    },

    modeFor(track) {
      return get().modes[track.id] ?? (get().autoDownload ? 'offline' : 'cloud');
    },

    setMode(trackId, mode) {
      // Asking for a download again also retries one that failed earlier.
      const vid = useLibrary.getState().tracks.find((t) => t.id === trackId)?.currentVersion?.id;
      set((s) => {
        const failed = { ...s.failed };
        if (mode === 'offline' && vid) delete failed[vid];
        return { modes: { ...s.modes, [trackId]: mode }, failed };
      });
      savePrefs();
      get().sync();
    },

    setAutoDownload(on) {
      set({ autoDownload: on });
      savePrefs();
      get().sync();
    },

    /** Reconcile local files with the library: fetch what's wanted, delete what isn't. */
    sync() {
      if (!offlineSupported) return;
      const { tracks } = useLibrary.getState();
      const wanted = new Map<string, { url: string; ext: string }>();
      for (const t of tracks) {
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
