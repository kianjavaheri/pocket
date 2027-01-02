import { useLocalSearchParams } from 'expo-router';
import { ArrowUpDown, ListMinus, MoreHorizontal, Plus } from 'lucide-react-native';

import {
  CollectionPageCover,
  openAddSongs,
  openCollectionActions,
  openMoveInCollection,
  orderCollection,
  removeFromCollection,
  removeTracksFromCollection,
  useCollection,
  useCollectionColor,
  useCollectionTracks,
} from '@/components/collections';
import { TableEmpty, TrackTable } from '@/components/desktop/TrackTable';
import { FAVORITES } from '@/components/favorites';
import { Button, IconButton } from '@/components/primitives';
import { colors } from '@/theme';

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

export default function CollectionPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useCollection(id);
  const tracks = useCollectionTracks(c);
  const color = useCollectionColor(c, tracks);
  if (!c) return <TableEmpty title="This collection was deleted" />;
  /** In the order they were starred. */
  const fixed = c.id === FAVORITES;
  return (
    <TrackTable
      key={c.id}
      title={c.name}
      cover={(size) => <CollectionPageCover collection={c} size={size} />}
      color={color}
      brief
      tracks={tracks}
      manual
      onOrder={fixed ? undefined : (ids) => orderCollection(c.id, ids)}
      rowActions={fixed ? undefined : (t) => [
        ...(tracks.length > 1
          ? [{ label: 'Move', opens: true, separatorBefore: true, icon: <ArrowUpDown {...ic} />, onPress: () => openMoveInCollection(c, t, tracks.map((x) => x.id)) }]
          : []),
        { label: `Remove from ${c.name}`, icon: <ListMinus {...ic} />, onPress: () => void removeFromCollection(c, t.id) },
      ]}
      bulkActions={(ids, done) => [
        {
          label: 'Remove',
          hint: 'Take the picked songs out of this collection',
          icon: <ListMinus size={13} color={colors.text} strokeWidth={2} />,
          onPress: () => void removeTracksFromCollection(c, ids).then(done),
        },
      ]}
      actions={
        <>
          <Button variant="secondary" title="Add songs" hint="Pick songs from your library" icon={<Plus size={13} color={colors.text} strokeWidth={2} />} onPress={() => openAddSongs(c)} />
          {fixed && !tracks.length ? null : (
            <IconButton label={`Options for ${c.name}`} size={28} onPress={() => openCollectionActions(c)}>
              <MoreHorizontal size={15} color={colors.textDim} />
            </IconButton>
          )}
        </>
      }
      empty={
        <TableEmpty title={fixed ? 'No favorites yet' : 'Empty collection'} body={fixed ? 'Click the star on a song and it shows up here.' : 'Add songs here, or right-click any song and choose Add to collection.'}>
          <Button title="Add songs" hint="Pick songs from your library" onPress={() => openAddSongs(c)} />
        </TableEmpty>
      }
    />
  );
}
