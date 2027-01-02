import type { Collection } from '@shared/types';
import { router, useFocusEffect } from 'expo-router';
import { Folder, MoreHorizontal, Plus } from 'lucide-react-native';
import { useCallback } from 'react';
import { FlatList, Platform, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { CollectionCover, createCollection, openCollectionActions, songCount } from '@/components/collections';
import { FAVORITES, useFavorites } from '@/components/favorites';
import { PageTitle } from '@/components/PageTitle';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { useFolders } from '@/stores/folders';
import { useLibrary } from '@/stores/library';
import { colors, fonts } from '@/theme';

const web = Platform.OS === 'web';

/** Collections: beat packs for artists, playlists for yourself. Newest-touched first. */
export default function CollectionsScreen() {
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const loaded = useLibrary((s) => s.loaded);
  const pull = usePullToRefresh(() => useLibrary.getState().refresh());
  const collections = useLibrary((s) => s.collections);
  const favorites = useFavorites();
  const maps = useFolders((s) => s.maps);
  useFocusEffect(
    useCallback(() => {
      void useFolders.getState().refresh();
    }, []),
  );
  const sorted = [...collections].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={sorted}
        keyExtractor={(c) => c.id}
        renderItem={({ item }) => <CollectionRow collection={item} />}
        ListHeaderComponent={
          <>
          <PageTitle
            title="Collections"
            right={
              <View style={{ marginRight: web ? 0 : -10 }}>
                <IconButton label="New collection" size={44} onPress={() => void createCollection()}>
                  <Plus size={22} color={colors.text} strokeWidth={1.8} />
                </IconButton>
              </View>
            }
          />
          {/* Always there, before the ones you make. */}
          <CollectionRow collection={favorites} />
          {maps.length ? (
            <Touchable onPress={() => router.push('/collections/folders')} style={styles.row} accessibilityLabel="Open folders">
              <View style={[styles.tile, { width: web ? 44 : 58, height: web ? 44 : 58 }]}>
                <Folder size={web ? 18 : 24} color={colors.textDim} strokeWidth={1.7} />
              </View>
              <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
                <Text style={styles.name}>Folders</Text>
                <Text variant="caption" numberOfLines={1}>{`On ${maps.map((m) => m.deviceName).join(', ')}`}</Text>
              </View>
            </Touchable>
          ) : null}
          </>
        }
        ListEmptyComponent={loaded ? <Empty /> : undefined}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={
          web ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' } : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }
        }
        refreshControl={web ? undefined : <RefreshControl {...pull} tintColor={colors.textDim} />}
      />
    </View>
  );
}

function CollectionRow({ collection: c }: { collection: Collection }) {
  const open = () => router.push(`/collections/${c.id}`);
  const fixed = c.id === FAVORITES;
  return (
    <Touchable onPress={open} onLongPress={fixed ? undefined : () => openCollectionActions(c)} style={styles.row} accessibilityLabel={`Open ${c.name}`}>
      <CollectionCover collection={c} size={web ? 44 : 58} />
      <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
        <Text numberOfLines={1} style={styles.name}>
          {c.name}
        </Text>
        <Text variant="caption">{fixed && !c.trackIds.length ? 'Tap the star on a song' : songCount(c.trackIds.length)}</Text>
      </View>
      {fixed ? null : (
        <IconButton label={`More options for ${c.name}`} onPress={() => openCollectionActions(c)} size={34}>
          <MoreHorizontal size={18} color={colors.textDim} strokeWidth={1.8} />
        </IconButton>
      )}
    </Touchable>
  );
}

function Empty() {
  return (
    <View style={{ paddingVertical: 48, alignItems: 'center', gap: 8 }}>
      <Text variant="heading">No collections yet</Text>
      <Text variant="caption" style={{ textAlign: 'center', maxWidth: 300, lineHeight: 19 }}>
        Group songs into a pack to send an artist, or a playlist for the car. Songs can be in more than one.
      </Text>
      <Touchable onPress={() => void createCollection()} style={styles.newBtn}>
        <Plus size={16} color={colors.accentText} strokeWidth={2.2} />
        <Text style={{ fontFamily: fonts.semibold, fontSize: 14, color: colors.accentText }}>New collection</Text>
      </Touchable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: web ? 6 : 8 },
  name: { fontFamily: fonts.semibold, fontSize: web ? 14 : 16, letterSpacing: -0.2, color: colors.text },
  tile: { borderRadius: 9, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  newBtn: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: colors.accent },
});
