// The desktop main-area song list: Library, a status, a tag, a collection, recently played.
import { shortKey, type Track } from '@shared/types';
import { router } from 'expo-router';
import { ArrowUpDown, Layers, MoreHorizontal, Play, Search, Shuffle, SquarePlus, Volume2, X } from 'lucide-react-native';
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, type TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { create } from 'zustand';

import { openTrackActions } from '@/components/actions';
import { Cover } from '@/components/Cover';
import { Field, IconButton, Text, Touchable } from '@/components/primitives';
import { stemCountLabel } from '@/components/stems';
import { bpmLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { statusInk, statusLabel, tempoKeyText } from '@/components/trackBits';
import { modKey } from '@/lib/desktop';
import { lastPlayed } from '@/lib/history';
import { type BpmRange, filterTracks, smartShuffle, type Sort, SORT_LABEL } from '@/lib/libraryView';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type SheetAction, ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';
import { dom } from './dom';
import { openTrackInNewTab } from './tabs';

type InputRef = React.ComponentRef<typeof TextInput>;
type ListSort = Sort | 'manual';

/** Sort for the library-style lists, remembered across pages; ⌘F asks the visible list to focus search. */
const useTableUi = create<{ sort: Sort; focusNonce: number }>(() => ({ sort: 'recent', focusNonce: 0 }));
export const focusListSearch = () => useTableUi.setState((s) => ({ focusNonce: s.focusNonce + 1 }));

const SORT_ALL: Record<ListSort, string> = { manual: 'Custom order', ...SORT_LABEL };

export interface TrackTableProps {
  title: string;
  /** Shown left of the title (status dot, collection cover…). */
  icon?: ReactNode;
  subtitle?: string;
  tracks: Track[];
  /** Keep the given order by default (collections, recently played). */
  manual?: boolean;
  /** Extra items at the top of a row's menu. */
  rowActions?: (t: Track, index: number) => SheetAction[];
  /** Buttons at the right of the toolbar. */
  actions?: ReactNode;
  empty?: ReactNode;
  footer?: ReactNode;
  /** Above the toolbar (e.g. the upload tray, "might be stems" banner). */
  banner?: ReactNode;
}

export function TrackTable({ title, icon, subtitle, tracks, manual, rowActions, actions, empty, footer, banner }: TrackTableProps) {
  const globalSort = useTableUi((s) => s.sort);
  const [manualSort, setManualSort] = useState<ListSort>('manual');
  const sort: ListSort = manual ? manualSort : globalSort;
  const setSort = (s: ListSort) => (manual ? setManualSort(s) : s !== 'manual' && useTableUi.setState({ sort: s }));
  const [query, setQuery] = useState('');
  const [bpm, setBpm] = useState<BpmRange | null>(null);
  const [musicalKey, setMusicalKey] = useState<string | null>(null);
  const [width, setWidth] = useState(900);
  const files = useDownloads((s) => s.files);
  const loaded = useLibrary((s) => s.loaded);
  const stems = useLibrary((s) => s.stems);
  const searchRef = useRef<InputRef>(null);
  const focusNonce = useTableUi((s) => s.focusNonce);

  useEffect(() => {
    if (focusNonce) searchRef.current?.focus();
  }, [focusNonce]);

  const visible = useMemo(() => filterTracks(tracks, { query, sort, bpm, musicalKey }, files), [tracks, query, sort, bpm, musicalKey, files]);
  const stemCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stems) if (s.parentId) m.set(s.parentId, (m.get(s.parentId) ?? 0) + 1);
    return m;
  }, [stems]);
  const hasTempoKey = tracks.some((t) => t.currentVersion?.bpm || t.currentVersion?.key);
  const filtered = !!(query || bpm || musicalKey);
  const cols = { added: width >= 700, tempo: width >= 600, status: width >= 480 };

  const playAll = (shuffle: boolean) => {
    const list = shuffle ? smartShuffle(visible, lastPlayed) : visible;
    if (list.length) void usePlayer.getState().playTracks(list.map((t) => t.id));
  };

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View style={styles.head}>
        <Animated.View style={[styles.titleRow, enter]}>
          {icon}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            <Text style={styles.subtitle}>{subtitle ?? `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`}</Text>
          </View>
        </Animated.View>
        {banner}
        <View style={styles.toolbar}>
          <Touchable onPress={() => playAll(false)} disabled={!visible.length} accessibilityLabel="Play" style={[styles.play, !visible.length && { opacity: 0.4 }]}>
            <Play size={15} color={colors.accentText} fill={colors.accentText} strokeWidth={0} style={{ marginLeft: 2 }} />
          </Touchable>
          {visible.length > 1 ? (
            <IconButton label="Shuffle" size={30} onPress={() => playAll(true)}>
              <Shuffle size={15} color={colors.textDim} strokeWidth={1.9} />
            </IconButton>
          ) : null}
          <View style={styles.search}>
            <Field
              ref={searchRef}
              value={query}
              onChangeText={setQuery}
              placeholder={`Search  ${modKey}F`}
              onKeyPress={(e) => {
                if ((e.nativeEvent as unknown as KeyboardEvent).key === 'Escape') {
                  setQuery('');
                  searchRef.current?.blur();
                }
              }}
              style={{ paddingLeft: 28, height: 30, fontSize: 12.5, backgroundColor: colors.surface }}
            />
            <View pointerEvents="none" style={{ position: 'absolute', left: 10, top: 9 }}>
              <Search size={12} color={colors.textFaint} strokeWidth={2} />
            </View>
            {query ? (
              <View style={{ position: 'absolute', right: 3, top: 3 }}>
                <IconButton label="Clear search" size={24} onPress={() => setQuery('')}>
                  <X size={12} color={colors.textDim} />
                </IconButton>
              </View>
            ) : null}
          </View>
          {hasTempoKey || bpm || musicalKey ? (
            <>
              <ToolPill label={bpm ? bpmLabel(bpm) : 'BPM'} active={!!bpm} onPress={() => openBpmFilter(bpm, setBpm)} />
              <ToolPill label={musicalKey ? shortKey(musicalKey) : 'Key'} active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, setMusicalKey)} />
            </>
          ) : null}
          <View style={{ flex: 1 }} />
          <ToolPill
            label={SORT_ALL[sort]}
            icon={<ArrowUpDown size={11} color={colors.textDim} strokeWidth={2} />}
            onPress={() =>
              ui.actions({
                title: 'Sort by',
                actions: ((manual ? ['manual', ...Object.keys(SORT_LABEL)] : Object.keys(SORT_LABEL)) as ListSort[]).map((s) => ({
                  label: SORT_ALL[s],
                  selected: s === sort,
                  onPress: () => setSort(s),
                })),
              })
            }
          />
          {actions}
        </View>
        <View style={styles.colHead}>
          <Text style={[styles.colText, { width: 28, textAlign: 'right' }]}>#</Text>
          <Text style={[styles.colText, { flex: 1, paddingLeft: 42 }]}>Title</Text>
          {cols.status ? <Text style={[styles.colText, { width: 92 }]}>Status</Text> : null}
          {cols.tempo ? <Text style={[styles.colText, { width: 96 }]}>BPM · Key</Text> : null}
          {cols.added ? <Text style={[styles.colText, { width: 84 }]}>Added</Text> : null}
          <Text style={[styles.colText, { width: 48, textAlign: 'right' }]}>Time</Text>
          <View style={{ width: 30 }} />
        </View>
      </View>
      <FlatList
        data={visible}
        keyExtractor={(t) => t.id}
        renderItem={({ item, index }) => (
          <Row track={item} index={index} list={visible} cols={cols} stemCount={stemCounts.get(item.id) ?? 0} extra={rowActions?.(item, index)} />
        )}
        ListEmptyComponent={
          loaded ? (
            filtered ? (
              <Text variant="caption" style={{ padding: 16 }}>
                No songs match.
              </Text>
            ) : (
              <>{empty}</>
            )
          ) : undefined
        }
        ListFooterComponent={<>{footer}</>}
        contentContainerStyle={{ paddingHorizontal: 28, paddingBottom: 28 }}
        style={{ flex: 1 }}
      />
    </View>
  );
}

const Row = memo(function Row({
  track,
  index,
  list,
  cols,
  stemCount,
  extra,
}: {
  track: Track;
  index: number;
  list: Track[];
  cols: { added: boolean; tempo: boolean; status: boolean };
  stemCount: number;
  extra?: SheetAction[];
}) {
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);
  const parent = useLibrary((s) => (track.parentId ? s.tracks.find((t) => t.id === track.parentId) : undefined));
  const [hover, setHover] = useState(false);
  const v = track.currentVersion;

  const play = () => void usePlayer.getState().playTracks(list.map((t) => t.id), index);
  const open = () => router.push(`/track/${track.id}`);
  const menu = () =>
    openTrackActions(track, {
      withPlay: true,
      extra: [...(extra ?? []), { label: 'Open in new tab', icon: <SquarePlus size={20} color={colors.text} strokeWidth={1.6} />, onPress: () => openTrackInNewTab(track.id) }],
    });

  const events = dom({
    onClick: (e: MouseEvent) => {
      if (e.detail === 2) play();
      else if (e.detail === 1) {
        if (e.metaKey || e.ctrlKey) openTrackInNewTab(track.id);
        else open();
      }
    },
    onAuxClick: (e: MouseEvent) => e.button === 1 && openTrackInNewTab(track.id),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      menu();
    },
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    role: 'button',
    'aria-label': track.title,
  });

  return (
    <View {...events} style={[styles.row, hover && { backgroundColor: colors.hover }]}>
      <View style={{ width: 28, alignItems: 'flex-end' }}>
        {hover ? (
          <IconButton label={`Play ${track.title}`} size={22} onPress={play}>
            <Play size={12} color={colors.text} fill={colors.text} strokeWidth={0} />
          </IconButton>
        ) : playing ? (
          <Volume2 size={13} color={colors.accent} strokeWidth={2} style={{ marginRight: 4 }} />
        ) : (
          <Text style={[styles.num, isCurrent && { color: colors.accent }]}>{index + 1}</Text>
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 10 }}>
        <Cover title={track.title} url={track.coverUrl} size={32} radius={5} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 13, color: isCurrent ? colors.accent : colors.text }}>
              {track.title}
            </Text>
            {stemCount ? (
              <View style={styles.chip}>
                <Layers size={10} color={colors.textDim} strokeWidth={2} />
                <Text style={styles.chipText}>{stemCountLabel(stemCount)}</Text>
              </View>
            ) : null}
          </View>
          {parent ? (
            <Text numberOfLines={1} style={{ fontSize: 11, color: colors.textFaint, marginTop: 1 }}>
              Stem of {parent.title}
            </Text>
          ) : null}
        </View>
      </View>
      {cols.status ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 92, color: track.parentId ? colors.textFaint : statusInk(track.status) }]}>
          {track.parentId ? 'Stem' : statusLabel(track.status)}
        </Text>
      ) : null}
      {cols.tempo ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 96 }]}>
          {tempoKeyText(v) || '–'}
        </Text>
      ) : null}
      {cols.added ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 84 }]}>
          {fmtDate(track.createdAt)}
        </Text>
      ) : null}
      <Text style={[styles.cell, { width: 48, textAlign: 'right', fontVariant: ['tabular-nums'] }]}>{formatDuration(v?.durationMs)}</Text>
      <View style={{ width: 30, alignItems: 'flex-end' }}>
        {hover ? (
          <IconButton label={`Options for ${track.title}`} size={24} onPress={menu}>
            <MoreHorizontal size={14} color={colors.textDim} />
          </IconButton>
        ) : null}
      </View>
    </View>
  );
});

function ToolPill({ label, icon, active, onPress }: { label: string; icon?: ReactNode; active?: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({ onClick: onPress, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), role: 'button' })}
      style={[styles.pill, active ? { backgroundColor: colors.text } : hover ? { backgroundColor: colors.surfaceHigh } : null]}>
      {icon}
      <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: active ? colors.accentText : colors.textDim }}>{label}</Text>
    </View>
  );
}

/** Centered message for an empty list. */
export function TableEmpty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <View style={{ paddingVertical: 56, alignItems: 'center', gap: 6 }}>
      <Text variant="heading">{title}</Text>
      {body ? (
        <Text variant="caption" style={{ textAlign: 'center', lineHeight: 18, maxWidth: 340 }}>
          {body}
        </Text>
      ) : null}
      {children ? <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>{children}</View> : null}
    </View>
  );
}

const fmtDate = (ms: number) => {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
};

const enter = {
  animationName: { from: { opacity: 0, transform: [{ translateY: 4 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } },
  animationDuration: '200ms',
  animationTimingFunction: 'ease-out',
} as const;

const styles = StyleSheet.create({
  head: { paddingHorizontal: 28, paddingTop: 22 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 },
  title: { fontFamily: fonts.bold, fontSize: 26, letterSpacing: -0.8, color: colors.text },
  subtitle: { fontSize: 12.5, color: colors.textDim, marginTop: 2 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  play: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginRight: 2 },
  search: { width: 220, flexShrink: 1, minWidth: 90, marginLeft: 4 },
  pill: { height: 26, borderRadius: 13, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.surface, cursor: 'default' as 'auto' },
  colHead: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 28,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  colText: { fontFamily: fonts.medium, fontSize: 11, color: colors.textFaint },
  row: { flexDirection: 'row', alignItems: 'center', height: 48, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 7, cursor: 'default' as 'auto' },
  num: { fontSize: 12, color: colors.textFaint, fontVariant: ['tabular-nums'], marginRight: 4 },
  cell: { fontSize: 12, color: colors.textDim },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 18, paddingHorizontal: 6, borderRadius: 5, backgroundColor: colors.surface },
  chipText: { fontFamily: fonts.medium, fontSize: 10.5, color: colors.textDim },
});
