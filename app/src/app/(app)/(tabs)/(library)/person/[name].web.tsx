import { useLocalSearchParams } from 'expo-router';
import { UserRound } from 'lucide-react-native';

import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { nameOf, partsOf, songsWith } from '@/components/producers';
import { useLibrary } from '@/stores/library';
import { colors } from '@/theme';

/** Everything someone is part of, whether they produced it, sing or rap on it, or are the artist. */
export default function PersonPage() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const list = songsWith(name, { tracks, stems });
  const written = nameOf(name, { tracks, stems });
  return (
    <TrackTable
      key={name}
      title={written}
      subtitle={list.length ? partsOf(name, list) : undefined}
      icon={<UserRound size={20} color={colors.text} strokeWidth={1.8} />}
      tracks={list}
      personal={name}
      empty={<TableEmpty title={`Nothing with ${written}`} body="Add them to a song as its producer or under Vocals." />}
    />
  );
}
