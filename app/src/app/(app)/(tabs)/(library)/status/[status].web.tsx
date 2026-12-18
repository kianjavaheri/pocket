import { STATUS_COLORS, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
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
      icon={<View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: STATUS_COLORS[status] ?? '#888' }} />}
      tracks={list}
      empty={<TableEmpty title={`Nothing in ${label}`} body="Change a song’s status from its page or its menu." />}
    />
  );
}
