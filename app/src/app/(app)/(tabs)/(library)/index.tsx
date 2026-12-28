import { type Track } from '@shared/types';
import { router } from 'expo-router';
import { ArrowUpDown, CheckCheck, ChevronDown, CircleCheck, ListTodo, Search } from 'lucide-react-native';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openTagActions, openTrackActions } from '@/components/actions';
import { useBottomChrome } from '@/components/bottomChrome';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { SELECT_BAR_H, SelectActions, SelectHeader, useSelection } from '@/components/SelectMode';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { ShuffleButton } from '@/components/ShuffleButton';
import { TrackRow } from '@/components/TrackRow';
import { openTrackSheet } from '@/components/TrackSheet';
import { StemReviewBanner } from '@/components/StemReview';
import { UploadTray } from '@/components/UploadTray';
import { API_URL } from '@/lib/api';
import { type BpmRange, type Filter, FILTER_LABEL, type KeyFilter, SORT_LABEL, sortChoices, useSort, useVisibleTracks } from '@/lib/libraryView';
import { bpmLabel, keyLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { openProducerFilter, producerFilterLabel } from '@/components/producers';
import { openTagManager } from '@/components/TagManager';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { unreadTodoCount, useTodos } from '@/stores/todos';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';

export default function Library() {
  const insets = useSafeAreaInsets();
  const { tags, loaded, error } = useLibrary();
  const pull = usePullToRefresh(() => useLibrary.getState().refresh());
  const offlineSupported = useDownloads((s) => s.supported);

  const [pickedTag, setTagFilter] = useState<string | null>(null);
  // A tag deleted while it was the filter stops filtering.
  const tagFilter = tags.some((t) => t.id === pickedTag) ? pickedTag : null;
  const [filter, setFilter] = useState<Filter>('all');
  const { sort, set: setSort } = useSort();
  const [bpm, setBpm] = useState<BpmRange | null>(null);
  const [musicalKey, setMusicalKey] = useState<KeyFilter | null>(null);
  const hasTempoKey = useLibrary((s) => s.tracks.some((t) => t.currentVersion?.bpm || t.currentVersion?.key));
  const [producer, setProducer] = useState<string | null>(null);
  const hasProducers = useLibrary((s) => s.tracks.some((t) => t.producer));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // Filter off the keystroke path so typing never waits on the list re-render.
  const deferredQuery = useDeferredValue(query);
  const bottom = useBottomChrome();

  const visible = useVisibleTracks({ query: deferredQuery, tagFilter, filter, sort, bpm, musicalKey, producer });
  const visibleIds = useMemo(() => visible.map((t) => t.id), [visible]);
  const sel = useSelection(visibleIds);

  const closeSearch = () => {
    setQuery('');
    setSearching(false);
  };

  const filters: Filter[] = offlineSupported ? ['all', 'offline', 'cloud'] : ['all'];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ paddingTop: insets.top + 6 }}>
        {sel.selecting ? (
          <SelectHeader count={sel.picked.length} allPicked={sel.allPicked} onToggleAll={sel.toggleAll} onDone={sel.stop} />
        ) : searching ? (
          <Animated.View entering={FadeIn.duration(160)} style={styles.searchRow}>
            <View style={styles.searchBox}>
              <Search size={16} color={colors.textFaint} strokeWidth={2} />
              <TextInput
                autoFocus
                value={query}
                onChangeText={setQuery}
                placeholder="Search tracks"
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
        ) : (
          <Animated.View entering={FadeIn.duration(160)} style={styles.titleRow}>
            <Text style={styles.title}>Library</Text>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {visible.length > 1 ? (
                <ShuffleButton size={44} iconSize={20} offColor={colors.text} />
              ) : null}
              <IconButton
                label="Sort"
                size={44}
                onPress={() =>
                  ui.actions({
                    title: 'Sort by',
                    actions: sortChoices(sort).map((s) => ({ label: SORT_LABEL[s], selected: s === sort, onPress: () => setSort(s) })),
                  })
                }>
                <ArrowUpDown size={20} color={colors.text} strokeWidth={1.8} />
              </IconButton>
              {visible.length ? (
                <IconButton label="Select songs" size={44} onPress={() => sel.start()}>
                  <CircleCheck size={20} color={colors.text} strokeWidth={1.8} />
                </IconButton>
              ) : null}
              <IconButton label="Search" size={44} onPress={() => setSearching(true)}>
                <Search size={20} color={colors.text} strokeWidth={1.8} />
              </IconButton>
              <TodoButton />
            </View>
          </Animated.View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills} style={{ flexGrow: 0 }}>
          {filters.map((f) => (
            <Pill
              key={f}
              label={FILTER_LABEL[f]}
              active={filter === f && !tagFilter && (f !== 'all' || (!bpm && !musicalKey && producer === null))}
              onPress={() => {
                setFilter(f);
                setTagFilter(null);
                if (f === 'all') {
                  setBpm(null);
                  setMusicalKey(null);
                  setProducer(null);
                }
              }}
            />
          ))}
          {hasTempoKey || bpm || musicalKey ? (
            <>
              <Pill menu label={bpm ? bpmLabel(bpm) : 'BPM'} active={!!bpm} onPress={() => openBpmFilter(bpm, setBpm)} />
              <Pill menu label={musicalKey ? keyLabel(musicalKey) : 'Key'} active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, setMusicalKey)} />
            </>
          ) : null}
          {hasProducers || producer !== null ? (
            <Pill menu label={producerFilterLabel(producer)} active={producer !== null} onPress={() => openProducerFilter(useLibrary.getState().tracks, producer, setProducer)} />
          ) : null}
          {tags.map((t) => (
            <Pill
              key={t.id}
              label={t.name}
              dot={t.color}
              active={tagFilter === t.id}
              onPress={() => setTagFilter(tagFilter === t.id ? null : t.id)}
              onLongPress={() => openTagActions(t.id)}
            />
          ))}
          <Pill label={tags.length ? 'Edit tags' : 'Tags'} muted onPress={openTagManager} />
        </ScrollView>
      </View>

      <FlatList
        data={visible}
        keyExtractor={(t) => t.id}
        renderItem={({ item, index }) => (
          <TrackRow
            track={item}
            picked={sel.selecting ? sel.picked.includes(item.id) : undefined}
            onPress={() => (sel.selecting ? sel.toggle(item.id) : onTrackPress(visible, index))}
            onMenu={() => openTrackActions(item, { extra: [selectAction(() => sel.start(item.id))] })}
          />
        )}
        extraData={sel.picked}
        ListHeaderComponent={
          <>
            <UploadTray />
            <StemReviewBanner />
          </>
        }
        ListEmptyComponent={loaded ? <EmptyState filtered={!!(query || tagFilter || filter !== 'all' || bpm || musicalKey || producer !== null)} error={error} /> : undefined}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: bottom + (sel.selecting ? SELECT_BAR_H + 10 : 0) }}
        refreshControl={<RefreshControl {...pull} tintColor={colors.textDim} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
      {sel.selecting ? <SelectActions ids={sel.picked} onDone={sel.stop} /> : null}
    </View>
  );
}

const selectAction = (onPress: () => void) => ({ label: 'Select', icon: <CircleCheck size={20} color={colors.text} strokeWidth={1.6} />, onPress });

function onTrackPress(list: Track[], index: number) {
  const t = list[index]!;
  const player = usePlayer.getState();
  const isCurrent = player.queue[player.index]?.trackId === t.id;
  if (isCurrent) {
    if (!openTrackSheet(t.id)) router.push(`/track/${t.id}`);
  } else {
    void player.playTracks(list.map((x) => x.id), index);
  }
}

/** To-do lives here now (Collections took its tab). The badge counts new ones only: opening the list, or holding the button, marks them as read. */
function TodoButton() {
  const count = useTodos(unreadTodoCount);
  useEffect(() => {
    void useTodos.getState().refresh();
  }, []);
  return (
    <IconButton
      label={count ? `To-do, ${count} new` : 'To-do'}
      size={44}
      onPress={() => router.push('/todo')}
      onLongPress={
        count
          ? () =>
              ui.actions({
                title: `${count} new ${count === 1 ? 'to-do' : 'to-dos'}`,
                actions: [{ label: 'Mark as read', icon: <CheckCheck size={20} color={colors.text} strokeWidth={1.6} />, onPress: () => void useTodos.getState().markSeen() }],
              })
          : undefined
      }>
      <ListTodo size={21} color={colors.text} strokeWidth={1.8} />
      {count ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
    </IconButton>
  );
}

function Pill({ label, dot, active, muted, menu, onPress, onLongPress }: { label: string; dot?: string; active?: boolean; muted?: boolean; menu?: boolean; onPress: () => void; onLongPress?: () => void }) {
  return (
    <Touchable onPress={onPress} onLongPress={onLongPress} haptics style={[styles.pill, active && { backgroundColor: colors.text }]}>
      {dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: active ? colors.accentText : muted ? colors.textDim : colors.text }}>{label}</Text>
      {menu ? <ChevronDown size={14} color={active ? colors.accentText : colors.textDim} strokeWidth={2.2} style={{ marginRight: -4 }} /> : null}
    </Touchable>
  );
}

function EmptyState({ filtered, error }: { filtered: boolean; error: string | null }) {
  const host = API_URL.replace(/^https?:\/\//, '');
  const [title, body] = error
    ? ['Offline', error]
    : filtered
      ? ['Nothing here', 'No tracks match these filters.']
      : ['Your library is empty', `Drag exports into Pocket on your computer (${host}) and they’ll show up here. Or tap + to import from Files.`];
  return (
    <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
      <Text variant="heading">{title}</Text>
      <Text variant="caption" style={{ textAlign: 'center', maxWidth: 300, lineHeight: 19 }}>
        {body}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 16, paddingRight: 6, height: 48 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 16, height: 48 },
  searchBox: { flex: 1, height: 38, borderRadius: 19, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, gap: 8 },
  searchInput: { flex: 1, height: 38, color: colors.text, fontFamily: fonts.regular, fontSize: 16, paddingRight: 8 },
  cancel: { height: 48, paddingHorizontal: 12, justifyContent: 'center' },
  title: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.8, color: colors.text },
  pills: { gap: 8, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 },
  badge: { position: 'absolute', top: 5, right: 3, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#F2B880', alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: fonts.bold, fontSize: 10.5, color: colors.accentText, fontVariant: ['tabular-nums'] },
  pill: { height: 30, borderRadius: 15, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surface },
});
