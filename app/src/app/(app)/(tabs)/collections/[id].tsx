import type { Collection, Track } from '@shared/types';
import { useLocalSearchParams } from 'expo-router';
import { ArrowDown, ArrowUp, ListMinus, MoreHorizontal, Play, Plus, Shuffle } from 'lucide-react-native';
import { FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openTrackActions } from '@/components/actions';
import { useBottomChrome } from '@/components/bottomChrome';
import {
  CollectionCover,
  moveInCollection,
  openAddSongs,
  openCollectionActions,
  removeFromCollection,
  songCount,
  useCollection,
  useCollectionTracks,
} from '@/components/collections';
import { PageTitle } from '@/components/PageTitle';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { openTrack } from '@/components/stems';
import { TrackRow } from '@/components/TrackRow';
import { lastPlayed } from '@/lib/history';
import { smartShuffle } from '@/lib/libraryView';
import { trackById } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

/** One collection on iPhone: its songs in order, play/shuffle, add, reorder. */
export default function CollectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const c = useCollection(id);
  const tracks = useCollectionTracks(c);

  if (!c) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 6, paddingHorizontal: 16 }}>
        <PageTitle title="Collection" back />
        <Text variant="caption">This collection was deleted.</Text>
      </View>
    );
  }

  const play = (index = 0) => void usePlayer.getState().playTracks(tracks.map((t) => t.id), index);
  const onPress = (t: Track, index: number) => {
    const p = usePlayer.getState();
    if (p.queue[p.index]?.trackId === t.id) openTrack(t.id);
    else play(index);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={tracks}
        keyExtractor={(t) => t.id}
        renderItem={({ item, index }) => (
          <TrackRow
            track={item}
            caption={item.parentId ? `Stem of ${trackById(item.parentId)?.title ?? 'a song'}` : undefined}
            onPress={() => onPress(item, index)}
            onMenu={() => openItemActions(c, item, index, tracks.length)}
          />
        )}
        ListHeaderComponent={
          <>
            <PageTitle
              title=""
              back
              right={
                <View style={{ marginRight: -10 }}>
                  <IconButton label={`More options for ${c.name}`} size={44} onPress={() => openCollectionActions(c)}>
                    <MoreHorizontal size={22} color={colors.text} strokeWidth={1.8} />
                  </IconButton>
                </View>
              }
            />
            <View style={styles.hero}>
              <CollectionCover collection={c} size={168} />
              <Text numberOfLines={2} style={styles.name}>
                {c.name}
              </Text>
              <Text variant="caption">{songCount(tracks.length)}</Text>
            </View>
            <View style={styles.buttons}>
              <Touchable onPress={() => play()} disabled={!tracks.length} haptics style={[styles.btn, { backgroundColor: colors.accent, opacity: tracks.length ? 1 : 0.4 }]}>
                <Play size={17} color={colors.accentText} fill={colors.accentText} strokeWidth={0} />
                <Text style={[styles.btnText, { color: colors.accentText }]}>Play</Text>
              </Touchable>
              <Touchable
                onPress={() => void usePlayer.getState().playTracks(smartShuffle(tracks, lastPlayed).map((t) => t.id))}
                disabled={tracks.length < 2}
                haptics
                style={[styles.btn, { backgroundColor: colors.surface, opacity: tracks.length > 1 ? 1 : 0.4 }]}>
                <Shuffle size={17} color={colors.text} strokeWidth={1.9} />
                <Text style={styles.btnText}>Shuffle</Text>
              </Touchable>
            </View>
          </>
        }
        ListFooterComponent={
          <Touchable onPress={() => openAddSongs(c)} style={styles.add} accessibilityLabel="Add songs">
            <View style={styles.addIcon}>
              <Plus size={20} color={colors.textDim} strokeWidth={1.8} />
            </View>
            <Text style={{ fontFamily: fonts.medium, fontSize: 15, color: colors.textDim }}>Add songs</Text>
          </Touchable>
        }
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
      />
    </View>
  );
}

function openItemActions(c: Collection, t: Track, index: number, count: number) {
  openTrackActions(t, {
    withPlay: true,
    extra: [
      ...(index > 0 ? [{ label: 'Move up', icon: <ArrowUp {...ic} />, onPress: () => void moveInCollection(c, t.id, -1) }] : []),
      ...(index < count - 1 ? [{ label: 'Move down', icon: <ArrowDown {...ic} />, onPress: () => void moveInCollection(c, t.id, 1) }] : []),
      { label: `Remove from ${c.name}`, icon: <ListMinus {...ic} />, onPress: () => void removeFromCollection(c, t.id) },
    ],
  });
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 6, marginTop: -4, marginBottom: 18 },
  name: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: -0.6, color: colors.text, textAlign: 'center', marginTop: 10 },
  buttons: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  btn: { flex: 1, height: 44, borderRadius: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  add: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7 },
  addIcon: { width: 46, height: 46, borderRadius: 7, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
});
