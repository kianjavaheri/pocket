import type { Collection, Library, Tag, Track } from '@shared/types';
import { useMemo } from 'react';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { isLocalId, local } from '@/lib/localLibrary';
import { outbox } from '@/lib/outbox';
import { kv } from '@/lib/storage';
import { ui } from './ui';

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
/** Newest first by when a song was added. Nothing you do to a song afterwards moves it. */
export const byAdded = (a: Track, b: Track) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1);

let rerun = false;
let inFlight: Promise<void> | null = null;
/** Changes made here. A library fetched while one was made may predate it, and would undo it on screen. */
let edits = 0;

export const useLibrary = create<LibraryState>((set, get) => {
  const persist = () => {
    edits++;
    const { userId, tracks, stems, tags, collections, lastSync } = get();
    // Songs kept on this device have their own storage (lib/localLibrary).
    const cloud = (ts: Track[]) => ts.filter((t) => !isLocalId(t.id));
    if (userId) void kv.set(cacheKey(userId), { tracks: cloud(tracks), stems: cloud(stems), tags, collections, lastSync } satisfies Snapshot);
  };

  const fetchLibrary = async () => {
    const forUser = get().userId;
    set({ refreshing: true });
    try {
      let before = edits;
      let lib = await api.library();
      // See `edits`: ask again (a few times at most; the next refresh settles the rest).
      for (let i = 0; i < 3 && edits !== before; i++) {
        before = edits;
        lib = await api.library();
      }
      if (get().userId !== forUser) return; // signed out (or in as someone else) meanwhile
      const tagIds = new Set(lib.tags.map((t) => t.id));
      set({ ...split([...lib.tracks, ...local.tracks(tagIds)].sort(byAdded)), tags: lib.tags, collections: lib.packs, lastSync: Date.now(), loaded: true, error: null });
      persist();
    } catch (e) {
      if (get().userId === forUser) set({ error: e instanceof ApiError ? e.message : 'Could not load your library.', loaded: true });
    } finally {
      set({ refreshing: false });
    }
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
        const [cached] = await Promise.all([
          kv.get<Snapshot>(cacheKey(userId)),
          local.load(userId).catch(() => ui.toast("Couldn't read the songs kept on this device.")),
          outbox.load(userId),
        ]);
        set({
          userId,
          ...split([...[...(cached?.tracks ?? []), ...(cached?.stems ?? [])].map(outbox.track), ...local.tracks()].sort(byAdded)),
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
      if (inFlight) {
        rerun = true;
        return inFlight;
      }
      inFlight = fetchLibrary();
      try {
        await inFlight;
      } finally {
        inFlight = null;
        if (rerun) {
          rerun = false;
          void get().refresh();
        }
      }
    },

    async ensureFresh() {
      // One already on its way (at launch) counts: wait for it.
      if (Date.now() - get().lastSync > STALE_AFTER) await (inFlight ?? get().refresh());
    },

    reset() {
      local.reset();
      outbox.reset();
      set({ userId: null, tracks: [], stems: [], tags: [], collections: [], loaded: false, lastSync: 0, error: null });
    },

    upsertTrack(t) {
      const tracks = get().tracks.filter((x) => x.id !== t.id);
      const stems = get().stems.filter((x) => x.id !== t.id);
      if (t.parentId) set({ tracks, stems: [t, ...stems].sort(byAdded) });
      else set({ tracks: [t, ...tracks].sort(byAdded), stems });
      persist();
    },
    removeTrack(id) {
      // A song takes its stems with it.
      const { tracks, stems, collections } = get();
      const gone = new Set([id, ...stems.filter((t) => t.parentId === id).map((t) => t.id)]);
      set({
        tracks: tracks.filter((t) => !gone.has(t.id)),
        stems: stems.filter((t) => !gone.has(t.id)),
        // The server refuses a collection that lists a song it doesn't have.
        collections: collections.map((c) => (c.trackIds.some((x) => gone.has(x)) ? { ...c, trackIds: c.trackIds.filter((x) => !gone.has(x)) } : c)),
      });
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
        stems: get().stems.map((t) => ({ ...t, tagIds: t.tagIds.filter((x) => x !== id) })),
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
