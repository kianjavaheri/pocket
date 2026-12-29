import { TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { useLocalSearchParams } from 'expo-router';

import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { StatusIcon } from '@/components/StatusIcon';
import { useLibrary } from '@/stores/library';

export default function StatusPage() {
  const { status } = useLocalSearchParams<{ status: TrackStatus }>();
  const tracks = useLibrary((s) => s.tracks);
  const label = TRACK_STATUSES.find((x) => x.id === status)?.label ?? 'Status';
  const list = tracks.filter((t) => t.status === status);
  return (
    <TrackTable
      key={status}
      title={label}
      icon={<StatusIcon status={status} size={20} />}
      tracks={list}
      empty={<TableEmpty title={`Nothing in ${label}`} body="Change a song’s status from its page or its menu." />}
    />
  );
}
