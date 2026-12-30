import { inkOn } from '@shared/design';
import { STATUS_COLORS, type Track, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { router } from 'expo-router';
import { ArrowUpDown, CheckCheck, CircleArrowDown, CircleCheck, Cloud, ListTodo, MessageSquare, Search, Tag as TagIcon, UserRound } from 'lucide-react-native';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openTagActions, openTrackActions } from '@/components/actions';
import { useBottomChrome } from '@/components/bottomChrome';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { SELECT_BAR_H, SelectActions, SelectHeader, SelectionContext, useSelection } from '@/components/SelectMode';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { StatusIcon } from '@/components/StatusIcon';
import { ShuffleButton } from '@/components/ShuffleButton';
import { TrackRow } from '@/components/TrackRow';
import { openTrackSheet } from '@/components/TrackSheet';
import { StemReviewBanner } from '@/components/StemReview';
import { UploadTray } from '@/components/UploadTray';
import { API_URL } from '@/lib/api';
import { type BpmRange, type Filter, FILTER_LABEL, inMenu, type KeyFilter, SORT_LABEL, sortChoices, useSort, useVisibleTracks } from '@/lib/libraryView';
import { bpmLabel, keyLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { openPersonFilter, personFilterLabel } from '@/components/producers';
import { openTagManager } from '@/components/TagManager';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { newComments, useComments } from '@/stores/comments';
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
  const tag = tags.find((t) => t.id === pickedTag);
  const tagFilter = tag?.id ?? null;
  const [filter, setFilter] = useState<Filter>('all');
  const [status, setStatus] = useState<TrackStatus | null>(null);
  const { sort, set: setSort } = useSort();
  const [bpm, setBpm] = useState<BpmRange | null>(null);
  const [musicalKey, setMusicalKey] = useState<KeyFilter | null>(null);
  const hasTempoKey = useLibrary((s) => s.tracks.some((t) => t.currentVersion?.bpm || t.currentVersion?.key));
  const [person, setPerson] = useState<string | null>(null);
  const hasPeople = useLibrary((s) => s.tracks.some((t) => t.producer || t.vocalist || t.artist));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // Filter off the keystroke path so typing never waits on the list re-render.
  const deferredQuery = useDeferredValue(query);
  const bottom = useBottomChrome();

  const visible = useVisibleTracks({ query: deferredQuery, tagFilter, filter, sort, bpm, musicalKey, person, status });
  const visibleIds = useMemo(() => visible.map((t) => t.id), [visible]);
  const sel = useSelection(visibleIds);

  const { start, toggle } = sel;
  const onPress = useCallback((_: Track, index: number) => onTrackPress(visible, index), [visible]);
  const onMenu = useCallback((t: Track) => openTrackActions(t, { extra: [selectAction(() => start(t.id))] }), [start]);

  const closeSearch = () => {
    setQuery('');
    setSearching(false);
  };

  const filtering = !!(tagFilter || filter !== 'all' || bpm || musicalKey || person !== null || status);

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
          <View style={styles.titleRow}>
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
                    actions: sortChoices(sort).map((s) => ({ label: SORT_LABEL[s], selected: s === inMenu(sort), onPress: () => setSort(s) })),
                  })
                }>
                <ArrowUpDown size={20} color={colors.text} strokeWidth={1.8} />
              </IconButton>
              {visible.length ? (
                <IconButton label="Select songs" size={44} instant onPress={() => start()}>
                  <CircleCheck size={20} color={colors.text} strokeWidth={1.8} />
                </IconButton>
              ) : null}
              <IconButton label="Search" size={44} onPress={() => setSearching(true)}>
                <Search size={20} color={colors.text} strokeWidth={1.8} />
              </IconButton>
              <CommentsButton />
              <TodoButton />
            </View>
          </View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills} style={{ flexGrow: 0 }}>
          <Pill
            label={FILTER_LABEL.all}
            active={!filtering}
            onPress={() => {
              setFilter('all');
              setTagFilter(null);
              setBpm(null);
              setMusicalKey(null);
              setPerson(null);
              setStatus(null);
            }}
          />
          {offlineSupported ? <WhereToggle filter={filter} onChange={setFilter} /> : null}
          <Pill
            label={status ? TRACK_STATUSES.find((s) => s.id === status)?.label : 'Status'}
            status={status}
            color={status ? STATUS_COLORS[status] : undefined}
            active={!!status}
            onPress={() => openStatusFilter(status, setStatus)}
          />
          {hasTempoKey || bpm || musicalKey ? (
            <>
              <Pill label={bpm ? bpmLabel(bpm) : 'BPM'} active={!!bpm} onPress={() => openBpmFilter(bpm, setBpm)} />
              <Pill label={musicalKey ? keyLabel(musicalKey) : 'Key'} active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, setMusicalKey)} />
            </>
          ) : null}
          {hasPeople || person !== null ? (
            <Pill
              icon={UserRound}
              label={person === null ? undefined : personFilterLabel(person)}
              hint="People"
              active={person !== null}
              onPress={() => openPersonFilter(useLibrary.getState().tracks, person, setPerson)}
            />
          ) : null}
          {tags.length > TAGS_OUT ? (
            <Pill
              icon={tag ? undefined : TagIcon}
              color={tag?.color}
              label={tag?.name ?? 'Tags'}
              active={!!tag}
              onPress={() => openTagFilter(tagFilter, setTagFilter)}
              onLongPress={tag ? () => openTagActions(tag.id) : undefined}
            />
          ) : (
            tags.map((t) => (
              <Pill
                key={t.id}
                label={t.name}
                color={t.color}
                active={tagFilter === t.id}
                onPress={() => setTagFilter(tagFilter === t.id ? null : t.id)}
                onLongPress={() => openTagActions(t.id)}
              />
            ))
          )}
          <Pill label={tags.length ? 'Edit tags' : 'Add tags'} muted onPress={openTagManager} />
        </ScrollView>
      </View>

      <SelectionContext value={sel.context}>
        <FlatList
          data={visible}
          keyExtractor={(t) => t.id}
          renderItem={({ item, index }) => <TrackRow track={item} index={index} onPress={onPress} onPick={toggle} onMenu={onMenu} />}
          ListHeaderComponent={
            <>
              <UploadTray />
              <StemReviewBanner />
            </>
          }
          ListEmptyComponent={loaded ? <EmptyState filtered={!!query || filtering} error={error} /> : undefined}
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: bottom + (sel.selecting ? SELECT_BAR_H + 10 : 0) }}
          refreshControl={<RefreshControl {...pull} tintColor={colors.textDim} />}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />
      </SelectionContext>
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
    void player.playTracks(list.map((x) => x.id), index, '/');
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

/** Only while there are new ones; the rest is under Profile. */
function CommentsButton() {
  const count = useComments(newComments);
  if (!count) return null;
  return (
    <IconButton label={`Comments, ${count} new`} size={44} onPress={() => router.push('/comments')}>
      <MessageSquare size={20} color={colors.text} strokeWidth={1.8} />
      <View style={styles.badge}>
        <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
      </View>
    </IconButton>
  );
}

/** More tags than this and they move into a menu, behind one button. */
const TAGS_OUT = 6;

function openTagFilter(current: string | null, onChange: (id: string | null) => void) {
  const { tags, tracks } = useLibrary.getState();
  ui.actions({
    title: 'Tags',
    actions: [
      { label: 'All songs', selected: !current, onPress: () => onChange(null) },
      ...tags.map((t, i) => ({
        label: `${t.name} · ${tracks.filter((x) => x.tagIds.includes(t.id)).length}`,
        icon: <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.color }} />,
        separatorBefore: !i,
        selected: current === t.id,
        onPress: () => onChange(t.id),
      })),
    ],
  });
}

function openStatusFilter(current: TrackStatus | null, onChange: (status: TrackStatus | null) => void) {
  const { tracks } = useLibrary.getState();
  ui.actions({
    title: 'Status',
    actions: [
      { label: 'All songs', selected: !current, onPress: () => onChange(null) },
      ...TRACK_STATUSES.map(({ id, label }, i) => ({
        label: `${label} · ${tracks.filter((t) => t.status === id).length}`,
        icon: <StatusIcon status={id} size={19} strokeWidth={1.8} />,
        separatorBefore: !i,
        selected: current === id,
        onPress: () => onChange(id),
      })),
    ],
  });
}

const WHERE = [
  { id: 'offline', icon: CircleArrowDown },
  { id: 'cloud', icon: Cloud },
] as const;

/** Downloaded, or only in the cloud: one of the two, or neither. */
function WhereToggle({ filter, onChange }: { filter: Filter; onChange: (f: Filter) => void }) {
  return (
    <View style={styles.where}>
      {WHERE.map(({ id, icon: Icon }) => {
        const on = filter === id;
        return (
          <Touchable
            key={id}
            haptics
            onPress={() => onChange(on ? 'all' : id)}
            accessibilityLabel={FILTER_LABEL[id]}
            accessibilityState={{ selected: on }}
            hitSlop={{ top: 8, bottom: 8 }}
            style={[styles.whereItem, on && { backgroundColor: colors.text }]}>
            <Icon size={16} color={on ? colors.accentText : colors.text} strokeWidth={2} />
          </Touchable>
        );
      })}
    </View>
  );
}

/** Without a `label` it's just the icon, and `hint` is what it's called. `color`: a dot, and all of it while it's the filter. */
function Pill({ label, hint, icon: Icon, status, color, active, muted, onPress, onLongPress }: { label?: string; hint?: string; icon?: typeof Cloud; status?: TrackStatus | null; color?: string; active?: boolean; muted?: boolean; onPress: () => void; onLongPress?: () => void }) {
  const ink = active ? (color ? inkOn(color) : colors.accentText) : muted ? colors.textDim : colors.text;
  return (
    <Touchable
      onPress={onPress}
      onLongPress={onLongPress}
      haptics
      accessibilityLabel={label ?? hint}
      accessibilityState={{ selected: !!active }}
      style={[styles.pill, !label && { paddingHorizontal: 11 }, active && { backgroundColor: color ?? colors.text }]}>
      {color && !active ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} /> : null}
      {status ? <StatusIcon status={status} size={14} color={ink} strokeWidth={2.2} /> : null}
      {Icon ? <Icon size={label ? 14 : 16} color={ink} strokeWidth={2} /> : null}
      {label ? (
        <Text numberOfLines={1} style={{ maxWidth: 150, fontFamily: fonts.medium, fontSize: 13, color: ink }}>
          {label}
        </Text>
      ) : null}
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
  where: { flexDirection: 'row', height: 30, borderRadius: 15, backgroundColor: colors.surface },
  whereItem: { width: 38, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  pill: { height: 30, borderRadius: 15, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surface },
});
