import { useEffect, useMemo, useState } from 'react';

import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { onPlayed, recentlyPlayed } from '@/lib/history';
import { findTrack, useLibrary } from '@/stores/library';
import type { Track } from '@shared/types';

/** Played on this computer, most recent first. */
export default function RecentPage() {
  const songs = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const [ids, setIds] = useState(recentlyPlayed);
  useEffect(() => onPlayed(() => setIds(recentlyPlayed())), []);
  const list = useMemo(
    () =>
      ids
        .map((id) => findTrack({ tracks: songs, stems }, id))
        .filter((t): t is Track => !!t)
        .slice(0, 100),
    [ids, songs, stems],
  );
  return (
    <TrackTable
      title="Recently played"
      tracks={list}
      manual
      empty={<TableEmpty title="Nothing played yet" body="Songs you play on this computer show up here." />}
    />
  );
}
