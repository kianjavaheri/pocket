import type { Collection, Library, Tag, Track } from '@shared/types';
import { useMemo } from 'react';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { kv } from '@/lib/storage';

// Signed media URLs in the library last 6–12h; refresh well before they can expire.
const STALE_AFTER = 4 * 3600_000;

interface LibraryState {
  userId: string | null;
  /** Songs: everything in the main list. Stems live in `stems`, under their song. */
  tracks: Track[];
  stems: Track[];
  tags: Tag[];
  collections: Collection[];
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
  upsertCollection(c: Collection): void;
  removeCollection(id: string): void;
}

const cacheKey = (userId: string) => `pocket.library.${userId}`;

type Snapshot = Pick<Library, 'tracks' | 'tags'> & { lastSync: number; stems?: Track[]; collections?: Collection[] };

const split = (all: Track[]) => ({ tracks: all.filter((t) => !t.parentId), stems: all.filter((t) => t.parentId) });
const byRecent = (a: Track, b: Track) => b.updatedAt - a.updatedAt;

let rerun = false;

export const useLibrary = create<LibraryState>((set, get) => {
  const persist = () => {
    const { userId, tracks, stems, tags, collections, lastSync } = get();
    if (userId) void kv.set(cacheKey(userId), { tracks, stems, tags, collections, lastSync } satisfies Snapshot);
  };

  return {
    userId: null,
    tracks: [],
    stems: [],
    tags: [],
    collections: [],
    loaded: false,
    refreshing: false,
    lastSync: 0,
    error: null,

    async load(userId) {
      if (get().userId !== userId) {
        const cached = await kv.get<Snapshot>(cacheKey(userId));
        set({
          userId,
          ...split([...(cached?.tracks ?? []), ...(cached?.stems ?? [])]),
          tags: cached?.tags ?? [],
          collections: cached?.collections ?? [],
          lastSync: cached?.lastSync ?? 0,
          loaded: !!cached,
        });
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
        set({ ...split(lib.tracks), tags: lib.tags, collections: lib.packs, lastSync: Date.now(), loaded: true, error: null });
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
      set({ userId: null, tracks: [], stems: [], tags: [], collections: [], loaded: false, lastSync: 0, error: null });
    },

    upsertTrack(t) {
      const tracks = get().tracks.filter((x) => x.id !== t.id);
      const stems = get().stems.filter((x) => x.id !== t.id);
      if (t.parentId) set({ tracks, stems: [t, ...stems].sort(byRecent) });
      else set({ tracks: [t, ...tracks].sort(byRecent), stems });
      persist();
    },
    removeTrack(id) {
      // A song takes its stems with it.
      set({ tracks: get().tracks.filter((t) => t.id !== id), stems: get().stems.filter((t) => t.id !== id && t.parentId !== id) });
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
    upsertCollection(c) {
      set({ collections: [c, ...get().collections.filter((x) => x.id !== c.id)].sort((a, b) => b.updatedAt - a.updatedAt) });
      persist();
    },
    removeCollection(id) {
      set({ collections: get().collections.filter((c) => c.id !== id) });
      persist();
    },
  };
});

/** A song or a stem. */
export const findTrack = (s: Pick<LibraryState, 'tracks' | 'stems'>, id: string | null | undefined) =>
  id ? s.tracks.find((t) => t.id === id) ?? s.stems.find((t) => t.id === id) : undefined;
export const trackById = (id: string) => findTrack(useLibrary.getState(), id);
export const useTrackById = (id: string | null | undefined) => useLibrary((s) => findTrack(s, id));
/** A song's stems, by name. */
export const useStems = (songId: string | null | undefined) => {
  const stems = useLibrary((s) => s.stems);
  return useMemo(
    () => (songId ? stems.filter((t) => t.parentId === songId).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })) : []),
    [stems, songId],
  );
};
/** Uploads waiting for "is this a stem of …?" */
export const useStemSuggestions = () => {
  const tracks = useLibrary((s) => s.tracks);
  return useMemo(() => tracks.filter((t) => t.suggestedParentId && tracks.some((x) => x.id === t.suggestedParentId)), [tracks]);
};
