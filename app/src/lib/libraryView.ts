import { KEY_ROOTS, parseKey, type Track, type TrackStatus } from '@shared/types';
import { useMemo } from 'react';
import { create } from 'zustand';

import { isLocalId } from '@/lib/localLibrary';
import { kv } from '@/lib/storage';
import { useDownloads } from '@/stores/downloads';
import { byAdded, useLibrary } from '@/stores/library';

export type Sort = 'recent' | 'updated' | 'oldest' | 'name' | 'longest';
export type Filter = 'all' | 'offline' | 'cloud';
export const SORT_LABEL: Record<Sort, string> = { recent: 'Newest first', updated: 'Latest version', oldest: 'Oldest first', name: 'Name', longest: 'Longest' };
export const FILTER_LABEL: Record<Filter, string> = { all: 'All', offline: 'Downloaded', cloud: 'Cloud only' };

const SORT_KEY = 'pocket.sort';
/** How the library is sorted, remembered on this device. */
export const useSort = create<{ sort: Sort; set: (s: Sort) => void }>((set) => ({
  sort: 'recent',
  set: (sort) => {
    set({ sort });
    void kv.set(SORT_KEY, sort);
  },
}));
void kv.get<Sort>(SORT_KEY).then((sort) => {
  if (sort && sort in SORT_LABEL) useSort.setState({ sort });
});

/** `ids` with `id` taken out and put back at `index` (0 = first). */
export function moveTo(ids: string[], id: string, index: number): string[] {
  const rest = ids.filter((x) => x !== id);
  if (rest.length === ids.length) return ids;
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, id);
  return rest;
}

/** Inclusive whole-BPM range; min === max for an exact tempo. */
export interface BpmRange {
  min: number;
  max: number;
}

export const matchesBpm = (t: Track, r: BpmRange) => {
  const bpm = t.currentVersion?.bpm;
  return bpm != null && Math.round(bpm) >= r.min && Math.round(bpm) <= r.max;
};

export type KeyMode = 'major' | 'minor';

/** A note (0 = C … 11 = B), a mode, or both; null leaves that part open. */
export interface KeyFilter {
  root: number | null;
  mode: KeyMode | null;
}

/** "F# minor" → { root: 6, mode: 'minor' }. */
export function keyParts(key: string | null | undefined): { root: number; mode: KeyMode } | null {
  const [root = '', mode] = (key && parseKey(key))?.split(' ') ?? [];
  const i = KEY_ROOTS.indexOf(root);
  return i < 0 ? null : { root: i, mode: mode as KeyMode };
}

export const matchesKey = (t: Track, f: KeyFilter) => {
  const k = keyParts(t.currentVersion?.key);
  return !!k && (f.root === null || k.root === f.root) && (f.mode === null || k.mode === f.mode);
};

export interface ListOptions {
  query?: string;
  tagFilter?: string | null;
  filter?: Filter;
  /** "manual" keeps the order given (collections, recently played). */
  sort: Sort | 'manual';
  bpm?: BpmRange | null;
  musicalKey?: KeyFilter | null;
  status?: TrackStatus | null;
}

/** Search, tag, download-state, tempo, key and status filters, then sort. */
export function filterTracks(tracks: Track[], o: ListOptions, files: Record<string, string> = {}): Track[] {
  const q = (o.query ?? '').trim().toLowerCase();
  const list = tracks.filter((t) => {
    if (o.tagFilter && !t.tagIds.includes(o.tagFilter)) return false;
    if (o.status && t.status !== o.status) return false;
    if (q && !t.title.toLowerCase().includes(q)) return false;
    if (o.bpm && !matchesBpm(t, o.bpm)) return false;
    if (o.musicalKey && !matchesKey(t, o.musicalKey)) return false;
    if (o.filter && o.filter !== 'all') {
      const isLocal = isLocalId(t.id) || !!(t.currentVersion && files[t.currentVersion.id]);
      if (o.filter === 'offline' ? !isLocal : isLocal) return false;
    }
    return true;
  });
  if (o.sort === 'manual') return list;
  return list.sort((a, b) => {
    switch (o.sort) {
      case 'oldest':
        return byAdded(b, a);
      case 'name':
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
      case 'longest':
        return (b.currentVersion?.durationMs ?? 0) - (a.currentVersion?.durationMs ?? 0);
      case 'updated':
        return (b.currentVersion?.createdAt ?? 0) - (a.currentVersion?.createdAt ?? 0) || byAdded(a, b);
      default:
        return byAdded(a, b);
    }
  });
}

/** Library songs after filters and sort. */
export function useVisibleTracks(o: ListOptions & { filter: Filter; sort: Sort }) {
  const tracks = useLibrary((s) => s.tracks);
  const files = useDownloads((s) => s.files);
  const { query, tagFilter, filter, sort, bpm, musicalKey, status } = o;
  return useMemo(
    () => filterTracks(tracks, { query, tagFilter, filter, sort, bpm, musicalKey, status }, files),
    [tracks, files, query, tagFilter, filter, sort, bpm, musicalKey, status],
  );
}

/**
 * Shuffle that feels less random: tracks you've touched lately come up more often, ones you
 * just heard sink to the back, and finished ideas still get a look in. Weighted random order
 * (Efraimidis–Spirakis: sort by -ln(U)/weight).
 */
export function smartShuffle<T extends { id: string; updatedAt: number }>(tracks: T[], lastPlayed: (id: string) => number, now = Date.now()): T[] {
  const DAY = 86_400_000;
  return tracks
    .map((t) => {
      const ageDays = Math.max(0, (now - t.updatedAt) / DAY);
      const sincePlay = now - lastPlayed(t.id);
      const fresh = 1 + 2 * Math.exp(-ageDays / 21); // recent work: up to 3×
      const heard = sincePlay < 2 * 3_600_000 ? 0.1 : sincePlay < DAY ? 0.4 : 1;
      return { t, key: -Math.log(Math.random() || 1e-9) / (fresh * heard) };
    })
    .sort((a, b) => a.key - b.key)
    .map((x) => x.t);
}
