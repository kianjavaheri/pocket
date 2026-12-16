import { useMemo } from 'react';

import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';

export type Sort = 'recent' | 'oldest' | 'name' | 'longest';
export type Filter = 'all' | 'offline' | 'cloud';
export const SORT_LABEL: Record<Sort, string> = { recent: 'Recent', oldest: 'Oldest', name: 'Name', longest: 'Longest' };
export const FILTER_LABEL: Record<Filter, string> = { all: 'All', offline: 'Downloaded', cloud: 'Cloud only' };

/** Library tracks after search, tag, download-state filters and sort. */
export function useVisibleTracks({ query, tagFilter, filter, sort }: { query: string; tagFilter: string | null; filter: Filter; sort: Sort }) {
  const tracks = useLibrary((s) => s.tracks);
  const files = useDownloads((s) => s.files);
  return useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = tracks.filter((t) => {
      if (tagFilter && !t.tagIds.includes(tagFilter)) return false;
      if (q && !t.title.toLowerCase().includes(q)) return false;
      if (filter !== 'all') {
        const isLocal = !!(t.currentVersion && files[t.currentVersion.id]);
        if (filter === 'offline' ? !isLocal : isLocal) return false;
      }
      return true;
    });
    return list.sort((a, b) => {
      switch (sort) {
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
  }, [tracks, tagFilter, query, filter, sort, files]);
}
