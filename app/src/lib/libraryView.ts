import { hasPerson, KEY_ROOTS, parseKey, type Track, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { useMemo } from 'react';
import { create } from 'zustand';

import { isLocalId } from '@/lib/localLibrary';
import { kv } from '@/lib/storage';
import { useDownloads } from '@/stores/downloads';
import { byAdded, useLibrary } from '@/stores/library';

/** `recent` is the order without any sort. `added` is the same one, picked by its column. */
export type Sort = 'recent' | 'added' | 'updated' | 'oldest' | 'name' | 'nameDesc' | 'longest' | 'shortest' | 'status' | 'statusDesc' | 'bpm' | 'bpmDesc' | 'key' | 'keyDesc' | 'type' | 'typeDesc' | 'producer' | 'producerDesc';
export type Filter = 'all' | 'offline' | 'cloud';
export const SORT_LABEL: Record<Sort, string> = {
  recent: 'Newest first',
  added: 'Newest first',
  updated: 'Latest version',
  oldest: 'Oldest first',
  name: 'Name',
  nameDesc: 'Name (Z to A)',
  longest: 'Longest',
  shortest: 'Shortest',
  status: 'Status',
  statusDesc: 'Status (done first)',
  bpm: 'BPM',
  bpmDesc: 'BPM (fastest first)',
  key: 'Key',
  keyDesc: 'Key (B to C)',
  type: 'File type',
  typeDesc: 'File type (Z to A)',
  producer: 'Producer',
  producerDesc: 'Producer (Z to A)',
};
const SORT_MENU: Sort[] = ['recent', 'updated', 'oldest', 'name', 'longest'];
/** What sort menus list: the everyday ones, plus the current one when it was picked from a column header. */
export const sortChoices = (current: string): Sort[] => (current in SORT_LABEL && current !== 'added' && !SORT_MENU.includes(current as Sort) ? [...SORT_MENU, current as Sort] : SORT_MENU);

/** The one of a menu's sorts that's on. */
export const inMenu = <S extends string>(s: S) => (s === 'added' ? 'recent' : s);

/** The desktop list's sortable columns: upwards on the first click, then downwards. */
export const COLUMN_SORTS = {
  title: ['name', 'nameDesc'],
  status: ['status', 'statusDesc'],
  bpm: ['bpm', 'bpmDesc'],
  key: ['key', 'keyDesc'],
  producer: ['producer', 'producerDesc'],
  type: ['type', 'typeDesc'],
  added: ['oldest', 'added'],
  time: ['shortest', 'longest'],
} as const satisfies Record<string, readonly [Sort, Sort]>;
export type SortColumn = keyof typeof COLUMN_SORTS;
/** Sorts that run from high to low (a caret pointing down). */
export const isDescending = (s: Sort) => s === 'added' || s === 'longest' || s.endsWith('Desc');

/** Clicking a column: up, down, then off: back to the list's own order, or else the newest first. */
export function nextSort(column: SortColumn, current: Sort | 'manual', manual = false): Sort | 'manual' {
  const [first, second] = COLUMN_SORTS[column];
  return current === first ? second : current !== second ? first : manual ? 'manual' : 'recent';
}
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

const LOOKS_KEY = 'pocket.listLooks';
/** How a list looks: as rows or as covers. */
export interface ListLook {
  covers: boolean;
}
/** Every list (by its path) keeps its own look on this device, like the windows of a file manager. */
const useLooks = create<{ looks: Record<string, Partial<ListLook>> }>(() => ({ looks: {} }));
export function useListLook(path: string): [ListLook, (look: ListLook) => void] {
  const covers = useLooks((s) => !!s.looks[path]?.covers);
  const look = useMemo(() => ({ covers }), [covers]);
  return [look, (to) => {
    const looks = { ...useLooks.getState().looks, [path]: to };
    useLooks.setState({ looks });
    void kv.set(LOOKS_KEY, looks);
  }];
}
void kv.get<Record<string, Partial<ListLook>>>(LOOKS_KEY).then((looks) => {
  if (looks) useLooks.setState((s) => ({ looks: { ...looks, ...s.looks } }));
});

/** What all of these songs have in common, to say once above them. */
export function inCommon(tracks: Track[]): { producer: string | null; tagIds: string[]; ms: number } {
  const [first] = tracks;
  const same = tracks.length > 1 && first ? first : null;
  return {
    producer: same?.producer && tracks.every((t) => t.producer === same.producer) ? same.producer : null,
    tagIds: same ? same.tagIds.filter((id) => tracks.every((t) => t.tagIds.includes(id))) : [],
    ms: tracks.reduce((n, t) => n + (t.currentVersion?.durationMs ?? 0), 0),
  };
}
/** "52 min", "1 h 4 min". Empty when it isn't known. */
export function longTime(ms: number): string {
  const min = Math.round(ms / 60_000);
  return !ms ? '' : min < 1 ? 'Under a minute' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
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
  /** Someone who's part of it, whatever they did; '' for songs that don't say who produced them. */
  person?: string | null;
}

/** "wav", "mp3": what kind of file the current version is. */
export const fileType = (t: Track) => (t.latestFile ?? t.currentVersion?.filename)?.match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase() ?? null;

/** What a column sorts by; null (nothing to sort by) goes last in both directions. */
const sortValue: Partial<Record<Sort, (t: Track) => number | string | null>> = {
  shortest: (t) => t.currentVersion?.durationMs || null,
  status: (t) => (t.parentId || t.status === 'none' ? null : TRACK_STATUSES.findIndex((s) => s.id === t.status)), // stems and songs without one show none
  bpm: (t) => t.currentVersion?.bpm || null,
  key: (t) => {
    const k = keyParts(t.currentVersion?.key);
    return k && k.root * 2 + (k.mode === 'minor' ? 1 : 0);
  },
};
sortValue.producer = (t) => t.producer?.toLowerCase() || null;
sortValue.producerDesc = sortValue.producer;
sortValue.type = fileType;
sortValue.typeDesc = fileType;
sortValue.longest = sortValue.shortest;
sortValue.statusDesc = sortValue.status;
sortValue.bpmDesc = sortValue.bpm;
sortValue.keyDesc = sortValue.key;

/** Search (title and people), tag, download-state, tempo, key, person and status filters, then sort. */
export function filterTracks(tracks: Track[], o: ListOptions, files: Record<string, string> = {}): Track[] {
  const q = (o.query ?? '').trim().toLowerCase();
  const list = tracks.filter((t) => {
    if (o.tagFilter && !t.tagIds.includes(o.tagFilter)) return false;
    if (o.status && t.status !== o.status) return false;
    if (q && ![t.title, t.producer, t.vocalist, t.artist].some((x) => x?.toLowerCase().includes(q))) return false;
    if (o.person != null && (o.person ? !hasPerson(t, o.person) : !!t.producer)) return false;
    if (o.bpm && !matchesBpm(t, o.bpm)) return false;
    if (o.musicalKey && !matchesKey(t, o.musicalKey)) return false;
    if (o.filter && o.filter !== 'all') {
      const isLocal = isLocalId(t.id) || !!(t.currentVersion && files[t.currentVersion.id]);
      if (o.filter === 'offline' ? !isLocal : isLocal) return false;
    }
    return true;
  });
  if (o.sort === 'manual') return list;
  const value = sortValue[o.sort];
  if (value) {
    const dir = isDescending(o.sort) ? -1 : 1;
    return list.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (x === null || y === null) return Number(x === null) - Number(y === null) || byAdded(a, b);
      return (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)) * dir || byAdded(a, b);
    });
  }
  return list.sort((a, b) => {
    switch (o.sort) {
      case 'oldest':
        return byAdded(b, a);
      case 'name':
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
      case 'nameDesc':
        return b.title.localeCompare(a.title, undefined, { sensitivity: 'base', numeric: true });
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
  const { query, tagFilter, filter, sort, bpm, musicalKey, status, person } = o;
  return useMemo(
    () => filterTracks(tracks, { query, tagFilter, filter, sort, bpm, musicalKey, status, person }, files),
    [tracks, files, query, tagFilter, filter, sort, bpm, musicalKey, status, person],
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
