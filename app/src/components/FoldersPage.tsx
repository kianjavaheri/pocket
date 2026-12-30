import type { FolderMap, Track } from '@shared/types';
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, Folder, Play } from 'lucide-react-native';
import { useCallback, useMemo } from 'react';
import { FlatList, Platform, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { songCount } from '@/components/collections';
import { openSong } from '@/components/noteJump';
import { PageTitle } from '@/components/PageTitle';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { TrackRow } from '@/components/TrackRow';
import { ago } from '@/lib/ago';
import { type FolderPlace, lookIn, pathTo } from '@/lib/folderMap';
import { useFolders } from '@/stores/folders';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';

const web = Platform.OS === 'web';
type Item = { kind: 'head'; map: FolderMap } | { kind: 'folder'; key: string; name: string; songs: number; to: FolderPlace } | { kind: 'song'; track: Track; index: number };

/** The computer's export folders, to look through. `place`: in one of them; without it, all there are. */
export function FoldersPage({ place }: { place?: FolderPlace }) {
  const at = place?.at ?? '';
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const { maps, loaded } = useFolders();
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const pull = usePullToRefresh(() => useFolders.getState().refresh());
  useFocusEffect(
    useCallback(() => {
      void useFolders.getState().refresh();
    }, []),
  );

  const byId = useMemo(() => new Map([...tracks, ...stems].map((t) => [t.id, t])), [tracks, stems]);
  const root = place && maps.find((m) => m.deviceId === place.device)?.roots.find((r) => r.name === place.root);
  const view = useMemo(() => (root ? lookIn(root, at, (id) => byId.has(id)) : null), [root, at, byId]);
  const from = place && pathTo(place);
  const ids = view?.songs ?? [];

  const items: Item[] = view
    ? [
        ...view.folders.map((f): Item => ({ kind: 'folder', key: f.path, name: f.name, songs: f.songs, to: { ...place!, at: f.path } })),
        ...view.songs.map((id, index): Item => ({ kind: 'song', track: byId.get(id)!, index })),
      ]
    : !place
      ? maps.flatMap((m): Item[] => [
          { kind: 'head', map: m },
          ...m.roots.map((x): Item => ({ kind: 'folder', key: `${m.deviceId}/${x.name}`, name: x.name, songs: new Set(x.songs.map(([, id]) => id).filter((id) => byId.has(id))).size, to: { device: m.deviceId, root: x.name, at: '' } })),
        ])
      : [];

  const press = (t: Track, index: number) => {
    const p = usePlayer.getState();
    if (p.queue[p.index]?.trackId === t.id) openSong(t);
    else void p.playTracks(ids, index, from);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={items}
        keyExtractor={(i) => (i.kind === 'head' ? i.map.deviceId : i.kind === 'folder' ? i.key : i.track.id)}
        renderItem={({ item }) =>
          item.kind === 'head' ? (
            <Text variant="caption" style={{ marginTop: 6, marginBottom: 4 }}>{`${item.map.deviceName} · updated ${ago(item.map.updatedAt)}`}</Text>
          ) : item.kind === 'song' ? (
            <TrackRow track={item.track} index={item.index} caption={item.track.parentId ? `Stem of ${byId.get(item.track.parentId)?.title ?? 'a song'}` : undefined} onPress={press} />
          ) : (
            <Touchable onPress={() => router.push(pathTo(item.to))} accessibilityLabel={`Open ${item.name}`} style={styles.row}>
              <View style={styles.tile}>
                <Folder size={web ? 18 : 22} color={colors.textDim} strokeWidth={1.7} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={styles.name}>
                  {item.name}
                </Text>
                <Text variant="caption">{songCount(item.songs)}</Text>
              </View>
              <ChevronRight size={17} color={colors.textFaint} strokeWidth={2} />
            </Touchable>
          )
        }
        ListHeaderComponent={
          <PageTitle
            title={at.split('/').pop() || place?.root || 'Folders'}
            back
            right={
              ids.length ? (
                <View style={{ marginRight: web ? 0 : -8 }}>
                  <IconButton label="Play this folder" size={44} onPress={() => void usePlayer.getState().playTracks(ids, undefined, from)}>
                    <Play size={20} color={colors.text} fill={colors.text} strokeWidth={0} />
                  </IconButton>
                </View>
              ) : undefined
            }
          />
        }
        ListEmptyComponent={
          loaded ? (
            <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
              <Text variant="heading">{!place ? 'No folders yet' : 'Nothing in here'}</Text>
              <Text variant="caption" style={{ textAlign: 'center', maxWidth: 300, lineHeight: 19 }}>
                {!place ? 'Choose an export folder in Pocket on your computer, and you can look through it here.' : 'Its songs were moved or deleted.'}
              </Text>
            </View>
          ) : undefined
        }
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={web ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' } : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
        refreshControl={web ? undefined : <RefreshControl {...pull} tintColor={colors.textDim} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7 },
  tile: { width: 46, height: 46, borderRadius: 7, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
});
