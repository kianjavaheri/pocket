import type { Track, TrackStatus } from '@shared/types';
import { useMemo } from 'react';

import { isLocalId } from '@/lib/localLibrary';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';

export type Sort = 'recent' | 'oldest' | 'name' | 'longest';
export type Filter = 'all' | 'offline' | 'cloud';
export const SORT_LABEL: Record<Sort, string> = { recent: 'Recent', oldest: 'Oldest', name: 'Name', longest: 'Longest' };
export const FILTER_LABEL: Record<Filter, string> = { all: 'All', offline: 'Downloaded', cloud: 'Cloud only' };

/** Inclusive whole-BPM range; min === max for an exact tempo. */
export interface BpmRange {
  min: number;
  max: number;
}

export const matchesBpm = (t: Track, r: BpmRange) => {
  const bpm = t.currentVersion?.bpm;
  return bpm != null && Math.round(bpm) >= r.min && Math.round(bpm) <= r.max;
};

export interface ListOptions {
  query?: string;
  tagFilter?: string | null;
  filter?: Filter;
  /** "manual" keeps the order given (collections, recently played). */
  sort: Sort | 'manual';
  bpm?: BpmRange | null;
  /** Stored form, e.g. "F# minor". */
  musicalKey?: string | null;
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
    if (o.musicalKey && t.currentVersion?.key !== o.musicalKey) return false;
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
        return a.createdAt - b.createdAt;
      case 'name':
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
      case 'longest':
        return (b.currentVersion?.durationMs ?? 0) - (a.currentVersion?.durationMs ?? 0);
      default:
        return b.updatedAt - a.updatedAt;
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
