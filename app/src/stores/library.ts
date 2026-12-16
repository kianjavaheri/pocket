import type { Library, Tag, Track } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { kv } from '@/lib/storage';

// Signed media URLs in the library last 6–12h; refresh well before they can expire.
const STALE_AFTER = 4 * 3600_000;

interface LibraryState {
  userId: string | null;
  tracks: Track[];
  tags: Tag[];
  loaded: boolean;
  refreshing: boolean;
  lastSync: number;
  error: string | null;

  load(userId: string): Promise<void>;
  refresh(): Promise<void>;
  ensureFresh(): Promise<void>;
  reset(): void;

  upsertTrack(t: Track): void;
  removeTrack(id: string): void;
  upsertTag(t: Tag): void;
  removeTag(id: string): void;
}

const cacheKey = (userId: string) => `pocket.library.${userId}`;

type Snapshot = Pick<Library, 'tracks' | 'tags'> & { lastSync: number };

let rerun = false;

export const useLibrary = create<LibraryState>((set, get) => {
  const persist = () => {
    const { userId, tracks, tags, lastSync } = get();
    if (userId) void kv.set(cacheKey(userId), { tracks, tags, lastSync } satisfies Snapshot);
  };

  return {
    userId: null,
    tracks: [],
    tags: [],
    loaded: false,
    refreshing: false,
    lastSync: 0,
    error: null,

    async load(userId) {
      if (get().userId !== userId) {
        const cached = await kv.get<Snapshot>(cacheKey(userId));
        set({ userId, ...(cached ?? { tracks: [], tags: [], lastSync: 0 }), loaded: !!cached });
      }
      await get().refresh();
    },

    async refresh() {
      // A change landed mid-fetch: run once more afterwards so it isn't lost.
      if (get().refreshing) {
        rerun = true;
        return;
      }
      set({ refreshing: true });
      try {
        const lib = await api.library();
        set({ tracks: lib.tracks, tags: lib.tags, lastSync: Date.now(), loaded: true, error: null });
        persist();
      } catch (e) {
        set({ error: e instanceof ApiError ? e.message : 'Could not load your library.', loaded: true });
      } finally {
        set({ refreshing: false });
        if (rerun) {
          rerun = false;
          void get().refresh();
        }
      }
    },

    async ensureFresh() {
      if (Date.now() - get().lastSync > STALE_AFTER) await get().refresh();
    },

    reset() {
      set({ userId: null, tracks: [], tags: [], loaded: false, lastSync: 0, error: null });
    },

    upsertTrack(t) {
      const tracks = get().tracks.filter((x) => x.id !== t.id);
      set({ tracks: [t, ...tracks].sort((a, b) => b.updatedAt - a.updatedAt) });
      persist();
    },
    removeTrack(id) {
      set({ tracks: get().tracks.filter((t) => t.id !== id) });
      persist();
    },
    upsertTag(tag) {
      const tags = get().tags;
      set({ tags: tags.some((t) => t.id === tag.id) ? tags.map((t) => (t.id === tag.id ? tag : t)) : [...tags, tag] });
      persist();
    },
    removeTag(id) {
      set({
        tags: get().tags.filter((t) => t.id !== id),
        tracks: get().tracks.map((t) => ({ ...t, tagIds: t.tagIds.filter((x) => x !== id) })),
      });
      persist();
    },
  };
});

export const trackById = (id: string) => useLibrary.getState().tracks.find((t) => t.id === id);
