import type { Collection, Track } from '@shared/types';
import { useLocalSearchParams } from 'expo-router';
import { ArrowUpDown, ChevronDown, CircleCheck, GripVertical, ListMinus, MoreHorizontal, Play, Plus, Search } from 'lucide-react-native';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { FlatList, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openTrackActions } from '@/components/actions';
import { useBottomChrome } from '@/components/bottomChrome';
import {
  CollectionPageCover,
  openAddSongs,
  openCollectionActions,
  openMoveInCollection,
  orderCollection,
  removeFromCollection,
  removeTracksFromCollection,
  songCount,
  useCollection,
  useCollectionColor,
  useCollectionTracks,
} from '@/components/collections';
import { veil } from '@/components/desktop/coverColor';
import { FAVORITES } from '@/components/favorites';
import { PageTitle } from '@/components/PageTitle';
import { Button, IconButton, Text, Touchable } from '@/components/primitives';
import { ReorderList } from '@/components/ReorderList';
import { openTrack } from '@/components/stems';
import { SELECT_BAR_H, SelectActions, SelectHeader, SelectionContext, useSelection } from '@/components/SelectMode';
import { ShuffleButton } from '@/components/ShuffleButton';
import { openSort, SongLine, useSongLines } from '@/components/songLines';
import { bpmLabel, keyLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { type BpmRange, filterTracks, inCommon, type KeyFilter, longTime, type Sort, useListLook } from '@/lib/libraryView';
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
  const color = useCollectionColor(c, tracks);
  const { width } = useWindowDimensions();
  const [was] = useState(() => kept.get(id) ?? PLAIN);
  const [sort, setSort] = useState(was.sort);
  const [bpm, setBpm] = useState(was.bpm);
  const [musicalKey, setMusicalKey] = useState(was.musicalKey);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const shownQuery = useDeferredValue(query);
  useEffect(() => void kept.set(id, { sort, bpm, musicalKey }), [id, sort, bpm, musicalKey]);
  const visible = useMemo(() => filterTracks(tracks, { query: shownQuery, sort, bpm, musicalKey }), [tracks, shownQuery, sort, bpm, musicalKey]);
  const [look, setLook] = useListLook(`/collections/${id}`);
  const { lines, size } = useSongLines(visible, look);
  const ids = useMemo(() => visible.map((t) => t.id), [visible]);
  const same = useMemo(() => inCommon(tracks), [tracks]);
  const sel = useSelection(ids);
  const [reordering, setReordering] = useState(false);
  const { start, toggle } = sel;
  const onPress = useCallback(
    (t: Track, index: number) => {
      const p = usePlayer.getState();
      if (p.queue[p.index]?.trackId === t.id) openTrack(t.id);
      else void p.playTracks(ids, index, `/collections/${id}`);
    },
    [ids, id],
  );
  const onMenu = useCallback((t: Track) => c && openItemActions(c, t, tracks.map((x) => x.id), () => start(t.id), () => setReordering(true)), [c, tracks, start]);

  if (!c) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 6, paddingHorizontal: 16 }}>
        <PageTitle title="Collection" back />
        <Text variant="caption">This collection was deleted.</Text>
      </View>
    );
  }

  if (reordering) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 6 }}>
        <View style={styles.reorderHead}>
          <View style={{ flex: 1 }}>
            <Text variant="heading">Reorder</Text>
            <Text variant="caption">Drag the handles</Text>
          </View>
          <Button title="Done" size="sm" onPress={() => setReordering(false)} />
        </View>
        {/* Starts over if songs come or go meanwhile (another device). */}
        <ReorderList key={tracks.map((t) => t.id).sort().join()} tracks={tracks} bottom={bottom} onOrder={(order) => orderCollection(c.id, order)} />
      </View>
    );
  }

  /** In the order they were starred. */
  const fixed = c.id === FAVORITES;
  const play = () => void usePlayer.getState().playTracks(ids, undefined, `/collections/${c.id}`);
  const cover = Math.round(Math.min(width * 0.6, 260));
  const hasTempoKey = tracks.some((t) => t.currentVersion?.bpm || t.currentVersion?.key);
  const top = insets.top + 6;
  const length = longTime(same.ms);
  const closeSearch = () => {
    setQuery('');
    setSearching(false);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SelectionContext value={sel.context}>
        <FlatList
          data={lines}
          keyExtractor={(l) => l.key}
          renderItem={({ item }) => <SongLine line={item} size={size} caption={stemOf} onPress={onPress} onPick={toggle} onMenu={onMenu} />}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            <>
              {color ? <Fade color={color} top={top} height={top + 54 + cover + 96} /> : null}
              {sel.selecting ? (
                <View style={{ marginHorizontal: -16 }}>
                  <SelectHeader count={sel.picked.length} allPicked={sel.allPicked} onToggleAll={sel.toggleAll} onDone={sel.stop} />
                </View>
              ) : (
                <PageTitle
                  title=""
                  back
                  right={
                    <View style={{ marginRight: -10, flexDirection: 'row' }}>
                      {tracks.length ? (
                        <IconButton label="Select songs" size={44} instant onPress={() => start()}>
                          <CircleCheck size={21} color={colors.text} strokeWidth={1.8} />
                        </IconButton>
                      ) : null}
                      {fixed && !tracks.length ? null : (
                        <IconButton label={`More options for ${c.name}`} size={44} onPress={() => openCollectionActions(c, tracks.length > 1 && !fixed ? [{ label: 'Reorder songs', icon: <GripVertical {...ic} />, onPress: () => setReordering(true) }] : [])}>
                          <MoreHorizontal size={22} color={colors.text} strokeWidth={1.8} />
                        </IconButton>
                      )}
                    </View>
                  }
                />
              )}
              <View style={styles.hero}>
                <View style={[styles.cover, { borderRadius: 10 }]}>
                  <CollectionPageCover collection={c} size={cover} />
                </View>
                <Text numberOfLines={2} style={styles.name}>
                  {c.name}
                </Text>
                <Text style={styles.about}>{[songCount(tracks.length), length].filter(Boolean).join(' · ')}</Text>
                {same.producer ? <Text style={styles.about}>Produced by {same.producer}</Text> : null}
              </View>
              {searching ? (
                <Animated.View entering={FadeIn.duration(160)} style={styles.tools}>
                  <View style={styles.searchBox}>
                    <Search size={16} color={colors.textFaint} strokeWidth={2} />
                    <TextInput
                      autoFocus
                      value={query}
                      onChangeText={setQuery}
                      placeholder={`Search in ${c.name}`}
                      placeholderTextColor={colors.textFaint}
                      selectionColor={colors.accent}
                      returnKeyType="search"
                      clearButtonMode="while-editing"
                      autoCorrect={false}
                      autoCapitalize="none"
                      style={styles.searchInput}
                    />
                  </View>
                  <Touchable onPress={closeSearch} hitSlop={12} style={styles.cancel}>
                    <Text style={{ fontFamily: fonts.medium, fontSize: 16, color: colors.text }}>Cancel</Text>
                  </Touchable>
                </Animated.View>
              ) : tracks.length ? (
                <View style={styles.tools}>
                  <Touchable onPress={play} disabled={!ids.length} haptics accessibilityLabel="Play" style={[styles.play, !ids.length && { opacity: 0.4 }]}>
                    <Play size={20} color={colors.accentText} fill={colors.accentText} strokeWidth={0} style={{ marginLeft: 3 }} />
                  </Touchable>
                  <ShuffleButton size={42} iconSize={20} offColor={colors.text} />
                  <IconButton label="Search" size={42} onPress={() => setSearching(true)}>
                    <Search size={20} color={colors.text} strokeWidth={1.8} />
                  </IconButton>
                  {hasTempoKey || bpm || musicalKey ? (
                    <>
                      <Filter label={bpm ? bpmLabel(bpm) : 'BPM'} active={!!bpm} onPress={() => openBpmFilter(bpm, setBpm)} />
                      <Filter label={musicalKey ? keyLabel(musicalKey) : 'Key'} active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, setMusicalKey)} />
                    </>
                  ) : null}
                  <View style={{ flex: 1 }} />
                  <View style={{ marginRight: -10 }}>
                    <IconButton label="Sort" size={42} onPress={() => openSort({ sort, manual: true, onSort: setSort, look, onLook: setLook, switchable: true })}>
                      <ArrowUpDown size={20} color={colors.text} strokeWidth={1.8} />
                    </IconButton>
                  </View>
                </View>
              ) : null}
              {tracks.length && !visible.length ? <Text variant="caption" style={{ textAlign: 'center', paddingVertical: 28 }}>No songs match.</Text> : null}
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
          contentContainerStyle={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom + (sel.selecting ? SELECT_BAR_H + 10 : 0) }}
        />
      </SelectionContext>
      {sel.selecting ? (
        <SelectActions
          ids={sel.picked}
          onDone={sel.stop}
          extra={[{ label: 'Remove', icon: <ListMinus size={20} color={colors.text} strokeWidth={1.8} />, onPress: () => void removeTracksFromCollection(c, sel.picked).then(sel.stop) }]}
        />
      ) : null}
    </View>
  );
}

const stemOf = (t: Track) => (t.parentId ? `Stem of ${trackById(t.parentId)?.title ?? 'a song'}` : undefined);

/** What was set in a collection, for as long as Pocket is open. */
interface Settings {
  sort: Sort | 'manual';
  bpm: BpmRange | null;
  musicalKey: KeyFilter | null;
}
const kept = new Map<string, Settings>();
const PLAIN: Settings = { sort: 'manual', bpm: null, musicalKey: null };

/** The color of its cover behind the top of the page, from behind the time and the battery on. Pulled down, there's more of it above. */
function Fade({ color, top, height }: { color: string; top: number; height: number }) {
  const image = `linear-gradient(to bottom, ${[[0.58, 0], [0.42, 38], [0.18, 74], [0, 100]].map(([share, at]) => `${veil(color, share!)} ${at}%`).join(', ')})`;
  return (
    <View pointerEvents="none" style={[styles.fade, { top: -top, height }]}>
      <View style={[styles.more, { backgroundColor: veil(color, 0.58) }]} />
      <View style={[StyleSheet.absoluteFill, { backgroundImage: image } as object]} />
    </View>
  );
}

function Filter({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Touchable onPress={onPress} haptics accessibilityLabel={label} accessibilityState={{ selected: active }} style={[styles.pill, active && { backgroundColor: colors.text }]}>
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 13, color: active ? colors.accentText : colors.text }}>
        {label}
      </Text>
      <ChevronDown size={13} color={active ? colors.accentText : colors.textDim} strokeWidth={2.2} style={{ marginRight: -3 }} />
    </Touchable>
  );
}

function openItemActions(c: Collection, t: Track, ids: string[], select: () => void, reorder: () => void) {
  openTrackActions(t, {
    extra: [
      { label: 'Select', icon: <CircleCheck {...ic} />, onPress: select },
      ...(ids.length > 1 && c.id !== FAVORITES ? [{ label: 'Move', opens: true, icon: <ArrowUpDown {...ic} />, onPress: () => openMoveInCollection(c, t, ids, reorder) }] : []),
      // (Every song's menu has that one for favorites.)
      ...(c.id === FAVORITES ? [] : [{ label: `Remove from ${c.name}`, icon: <ListMinus {...ic} />, onPress: () => void removeFromCollection(c, t.id) }]),
    ],
  });
}

const styles = StyleSheet.create({
  reorderHead: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: 16, marginBottom: 8 },
  fade: { position: 'absolute', left: -16, right: -16 },
  more: { position: 'absolute', left: 0, right: 0, bottom: '100%', height: 600 },
  hero: { alignItems: 'center', gap: 3, marginTop: -4, marginBottom: 16 },
  cover: { boxShadow: '0 14px 40px rgba(0,0,0,0.45)', marginBottom: 16 },
  name: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 33, letterSpacing: -0.9, color: colors.text, textAlign: 'center' },
  about: { fontSize: 14, lineHeight: 19, color: 'rgba(255,255,255,0.68)' },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 46, marginBottom: 12 },
  play: { width: 46, height: 46, borderRadius: 23, marginRight: 4, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  pill: { height: 32, borderRadius: 16, paddingHorizontal: 12, marginRight: 4, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.surface },
  searchBox: { flex: 1, height: 38, borderRadius: 19, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, gap: 8 },
  searchInput: { flex: 1, height: 38, color: colors.text, fontFamily: fonts.regular, fontSize: 16, paddingRight: 8 },
  cancel: { height: 46, paddingLeft: 12, justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7 },
  addIcon: { width: 46, height: 46, borderRadius: 7, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
});
