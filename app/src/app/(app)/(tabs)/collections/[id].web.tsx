import { useLocalSearchParams } from 'expo-router';
import { ArrowDown, ArrowUp, ListMinus, MoreHorizontal, Plus } from 'lucide-react-native';

import {
  CollectionCover,
  moveInCollection,
  openAddSongs,
  openCollectionActions,
  removeFromCollection,
  removeTracksFromCollection,
  songCount,
  useCollection,
  useCollectionTracks,
} from '@/components/collections';
import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { Button, IconButton } from '@/components/primitives';
import { colors } from '@/theme';

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

export default function CollectionPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useCollection(id);
  const tracks = useCollectionTracks(c);
  if (!c) return <TableEmpty title="This collection was deleted" />;
  return (
    <TrackTable
      key={c.id}
      title={c.name}
      subtitle={songCount(tracks.length)}
      icon={<CollectionCover collection={c} size={56} />}
      tracks={tracks}
      manual
      rowActions={(t) => {
        const i = c.trackIds.indexOf(t.id);
        return [
          ...(i > 0 ? [{ label: 'Move up', icon: <ArrowUp {...ic} />, onPress: () => void moveInCollection(c, t.id, -1) }] : []),
          ...(i < c.trackIds.length - 1 ? [{ label: 'Move down', icon: <ArrowDown {...ic} />, onPress: () => void moveInCollection(c, t.id, 1) }] : []),
          { label: `Remove from ${c.name}`, icon: <ListMinus {...ic} />, onPress: () => void removeFromCollection(c, t.id) },
        ];
      }}
      bulkActions={(ids, done) => [
        {
          label: 'Remove',
          icon: <ListMinus size={13} color={colors.text} strokeWidth={2} />,
          onPress: () => void removeTracksFromCollection(c, ids).then(done),
        },
      ]}
      actions={
        <>
          <Button variant="secondary" title="Add songs" icon={<Plus size={13} color={colors.text} strokeWidth={2} />} onPress={() => openAddSongs(c)} />
          <IconButton label={`Options for ${c.name}`} size={28} onPress={() => openCollectionActions(c)}>
            <MoreHorizontal size={15} color={colors.textDim} />
          </IconButton>
        </>
      }
      empty={
        <TableEmpty title="Empty collection" body="Add songs here, or right-click any song and choose Add to collection.">
          <Button title="Add songs" onPress={() => openAddSongs(c)} />
        </TableEmpty>
      }
    />
  );
}
