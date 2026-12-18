import { shortKey, type Track } from '@shared/types';
import { router } from 'expo-router';
import { ArrowUpDown, ListTodo, Search, Shuffle } from 'lucide-react-native';
import { useDeferredValue, useEffect, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openTagActions } from '@/components/actions';
import { useBottomChrome } from '@/components/bottomChrome';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { TrackRow } from '@/components/TrackRow';
import { openTrackSheet } from '@/components/TrackSheet';
import { StemReviewBanner } from '@/components/StemReview';
import { UploadTray } from '@/components/UploadTray';
import { API_URL } from '@/lib/api';
import { lastPlayed } from '@/lib/history';
import { type BpmRange, type Filter, FILTER_LABEL, smartShuffle, type Sort, SORT_LABEL, useVisibleTracks } from '@/lib/libraryView';
import { bpmLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { openTagManager } from '@/components/TagManager';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { openTodoCount, useTodos } from '@/stores/todos';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';

export default function Library() {
  const insets = useSafeAreaInsets();
  const { tags, refreshing, loaded, error } = useLibrary();
  const offlineSupported = useDownloads((s) => s.supported);

  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('recent');
  const [bpm, setBpm] = useState<BpmRange | null>(null);
  const [musicalKey, setMusicalKey] = useState<string | null>(null);
  const hasTempoKey = useLibrary((s) => s.tracks.some((t) => t.currentVersion?.bpm || t.currentVersion?.key));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // Filter off the keystroke path so typing never waits on the list re-render.
  const deferredQuery = useDeferredValue(query);
  const bottom = useBottomChrome();

  const visible = useVisibleTracks({ query: deferredQuery, tagFilter, filter, sort, bpm, musicalKey });

  const closeSearch = () => {
    setQuery('');
    setSearching(false);
  };

  const filters: Filter[] = offlineSupported ? ['all', 'offline', 'cloud'] : ['all'];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ paddingTop: insets.top + 6 }}>
        {searching ? (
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
                <IconButton label="Shuffle" size={44} onPress={() => void usePlayer.getState().playTracks(smartShuffle(visible, lastPlayed).map((t) => t.id))}>
                  <Shuffle size={20} color={colors.text} strokeWidth={1.8} />
                </IconButton>
              ) : null}
              <IconButton
                label="Sort"
                size={44}
                onPress={() =>
                  ui.actions({
                    title: 'Sort by',
                    actions: (Object.keys(SORT_LABEL) as Sort[]).map((s) => ({ label: SORT_LABEL[s], selected: s === sort, onPress: () => setSort(s) })),
                  })
                }>
                <ArrowUpDown size={20} color={colors.text} strokeWidth={1.8} />
              </IconButton>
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
              active={filter === f && !tagFilter && (f !== 'all' || (!bpm && !musicalKey))}
              onPress={() => {
                setFilter(f);
                setTagFilter(null);
                if (f === 'all') {
                  setBpm(null);
                  setMusicalKey(null);
                }
              }}
            />
          ))}
          {hasTempoKey || bpm || musicalKey ? (
            <>
              <Pill label={bpm ? bpmLabel(bpm) : 'BPM'} active={!!bpm} onPress={() => openBpmFilter(bpm, setBpm)} />
              <Pill label={musicalKey ? shortKey(musicalKey) : 'Key'} active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, setMusicalKey)} />
            </>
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
        renderItem={({ item, index }) => <TrackRow track={item} onPress={() => onTrackPress(visible, index)} />}
        ListHeaderComponent={
          <>
            <UploadTray />
            <StemReviewBanner />
          </>
        }
        ListEmptyComponent={loaded ? <EmptyState filtered={!!(query || tagFilter || filter !== 'all' || bpm || musicalKey)} error={error} /> : undefined}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: bottom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => useLibrary.getState().refresh()} tintColor={colors.textDim} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
    </View>
  );
}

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

/** To-do lives here now (Collections took its tab): a checklist with the open count. */
function TodoButton() {
  const count = useTodos((s) => openTodoCount(s.items));
  useEffect(() => {
    void useTodos.getState().refresh();
  }, []);
  return (
    <IconButton label={count ? `To-do, ${count} open` : 'To-do'} size={44} onPress={() => router.push('/todo')}>
      <ListTodo size={21} color={colors.text} strokeWidth={1.8} />
      {count ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
    </IconButton>
  );
}

function Pill({ label, dot, active, muted, onPress, onLongPress }: { label: string; dot?: string; active?: boolean; muted?: boolean; onPress: () => void; onLongPress?: () => void }) {
  return (
    <Touchable onPress={onPress} onLongPress={onLongPress} haptics style={[styles.pill, active && { backgroundColor: colors.text }]}>
      {dot ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} /> : null}
      <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: active ? colors.accentText : muted ? colors.textDim : colors.text }}>{label}</Text>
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
