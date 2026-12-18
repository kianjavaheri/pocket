import { useLocalSearchParams } from 'expo-router';
import { MoreHorizontal } from 'lucide-react-native';
import { View } from 'react-native';

import { openTagActions } from '@/components/actions';
import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { IconButton } from '@/components/primitives';
import { useLibrary } from '@/stores/library';
import { colors } from '@/theme';

export default function TagPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tag = useLibrary((s) => s.tags.find((t) => t.id === id));
  const songs = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const list = [...songs, ...stems].filter((t) => t.tagIds.includes(id));
  return (
    <TrackTable
      key={id}
      title={tag?.name ?? 'Tag'}
      icon={<View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: tag?.color ?? colors.textFaint }} />}
      tracks={list}
      actions={
        tag ? (
          <IconButton label={`Options for ${tag.name}`} size={28} onPress={() => openTagActions(tag.id)}>
            <MoreHorizontal size={15} color={colors.textDim} />
          </IconButton>
        ) : null
      }
      empty={<TableEmpty title={tag ? `Nothing tagged ${tag.name}` : 'This tag was deleted'} body={tag ? 'Add tags from a song’s menu.' : undefined} />}
    />
  );
}
