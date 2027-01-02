// The desktop main-area song list: Library, a status, a tag, a collection, recently played.
import { inkOn } from '@shared/design';
import { producersOf, type Tag as TagType, type Track } from '@shared/types';
import { usePathname } from 'expo-router';
import { ArrowUpDown, Check, ChevronDown, ChevronUp, CircleCheck, Layers, LayoutGrid, ListPlus, MoreHorizontal, Play, Search, Tag, Trash2, UserRound, Volume2, X } from 'lucide-react-native';
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, type TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { create } from 'zustand';

import { awayLabel } from '@/components/localSongs';
import { bulkDelete, bulkPlay, openBulkMenu, openBulkStatus, openBulkTags } from '@/components/bulk';
import { openAddToCollection } from '@/components/collections';
import { Cover } from '@/components/Cover';
import { DownloadBadge } from '@/components/DownloadControl';
import { canFavorite, FavoriteButton, FavoriteMark } from '@/components/favorites';
import { LookSwitch } from '@/components/LookSwitch';
import { Field, IconButton, OnColor, Text } from '@/components/primitives';
import { openPersonFilter, personFilterLabel, type RoleId, ROLES } from '@/components/producers';
import { AddProducer, ProducerPill } from '@/components/ProducerPill';
import { ShuffleButton } from '@/components/ShuffleButton';
import { stemCountLabel } from '@/components/stems';
import { SwipeToQueue } from '@/components/SwipeToQueue';
import { bpmLabel, keyLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { statusInk, statusLabel, tempoKeyText } from '@/components/trackBits';
import { modKey } from '@/lib/desktop';
import { isPhoneBrowser } from '@/lib/device';
import { type BpmRange, COLUMN_SORTS, fileType, filterTracks, inCommon, inMenu, isDescending, type KeyFilter, longTime, moveTo, nextSort, type Sort, SORT_LABEL, sortChoices, type SortColumn, useListLook, useSort } from '@/lib/libraryView';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type SheetAction, ui, useUi } from '@/stores/ui';
import { colors, fonts, formatDuration, playingBg } from '@/theme';
import { over } from './coverColor';
import { dom } from './dom';
import { Lines, type LinesRef } from './Lines';
import { usePlace } from './place';
import { arrowed, pointedRow, rowKey } from './pointed';
import { rowOf, type SongItemProps, useSongItem } from './songItem';
import { SongTile, TILE_PAD, tilesIn } from './SongTile';
import { useTabs } from './tabs';
import { usePalette } from './paletteStore';
import { useTrackDrag } from './trackDrag';

const ROW_H = 48;

type InputRef = React.ComponentRef<typeof TextInput>;
type ListSort = Sort | 'manual';

/** ⌘F asks the visible list to focus search. */
const useTableUi = create<{ focusNonce: number }>(() => ({ focusNonce: 0 }));
/** When search was last asked for and no list has answered yet. */
let searchAsked = 0;
export const focusListSearch = () => {
  searchAsked = Date.now();
  useTableUi.setState((s) => ({ focusNonce: s.focusNonce + 1 }));
};

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

const SORT_ALL: Record<ListSort, string> = { manual: 'Custom order', ...SORT_LABEL };

export interface TrackTableProps {
  title: string;
  /** Shown left of the title (status dot…). */
  icon?: ReactNode;
  /** A big cover instead, in the size there's room for, with its color behind the top of the page. */
  cover?: (size: number) => ReactNode;
  color?: string | null;
  subtitle?: string;
  /** What all these songs have in common is said once, at the top, and a row only says what a page like this needs. */
  brief?: boolean;
  tracks: Track[];
  /** They're someone's: with what that person did on them to filter and sort by. */
  personal?: string;
  /** Keep the given order by default (collections, recently played). */
  manual?: boolean;
  /** Rows can be dragged into another order (while the list shows its own order, unfiltered). */
  onOrder?: (ids: string[]) => void;
  /** Extra items at the top of a row's menu. */
  rowActions?: (t: Track, index: number) => SheetAction[];
  /** Buttons at the right of the title (e.g. a collection's Add songs). */
  actions?: ReactNode;
  empty?: ReactNode;
  footer?: ReactNode;
  /** Above the toolbar (e.g. the upload tray, "unsorted" banner). */
  banner?: ReactNode;
  /** Extra buttons in select mode (e.g. Remove from this collection). */
  bulkActions?: (ids: string[], done: () => void) => BulkAction[];
}

export interface BulkAction {
  label: string;
  /** The tooltip. */
  hint?: string;
  icon: ReactNode;
  onPress: () => void;
  danger?: boolean;
}

/** What was set in a list, for as long as Pocket is open: coming back to a tab shows what it showed. */
interface Settings {
  sort: ListSort;
  query: string;
  bpm: BpmRange | null;
  musicalKey: KeyFilter | null;
  person: string | null;
  tag: string | null;
  role: RoleId | null;
  first: RoleId | null;
}
const views = new Map<string, Settings>();
const PLAIN: Settings = { sort: 'manual', query: '', bpm: null, musicalKey: null, person: null, tag: null, role: null, first: null };

export function TrackTable(props: TrackTableProps) {
  const now = usePathname();
  // (On its way out the page is already another one.)
  const [path] = useState(now);
  const place = usePlace(path);
  return <Table key={place} place={place} path={path} {...props} />;
}

function Table({ place, path, title, icon, cover, color, subtitle, brief, tracks: given, personal, manual, onOrder, rowActions, actions, empty, footer, banner, bulkActions }: TrackTableProps & { place: string; path: string }) {
  const globalSort = useSort((s) => s.sort);
  const [was] = useState(() => views.get(place) ?? PLAIN);
  const [manualSort, setManualSort] = useState<ListSort>(was.sort);
  const sort: ListSort = manual ? manualSort : globalSort;
  // In a list with an order of its own, newest first is a sort like any other: its column shows it.
  const sortBy = (s: ListSort) => (manual ? setManualSort(s === 'recent' ? 'added' : s) : s !== 'manual' && useSort.getState().set(s));
  // A person's page: only what they produced or sing on, or that at the top.
  const [role, setRole] = useState(was.role);
  const [first, setFirst] = useState(was.first);
  const roles = useMemo(() => (personal ? ROLES.map((r) => ({ ...r, ids: new Set(given.filter((t) => r.did(t, personal)).map((t) => t.id)) })) : []), [personal, given]);
  const only = roles.find((r) => r.id === role);
  const top = roles.find((r) => r.id === first && r.ids.size);
  const tracks = useMemo(() => (only ? given.filter((t) => only.ids.has(t.id)) : given), [given, only]);
  const setSort = (s: ListSort) => {
    setFirst(null);
    sortBy(s);
  };
  const [query, setQuery] = useState(was.query);
  const [bpm, setBpm] = useState(was.bpm);
  const [musicalKey, setMusicalKey] = useState(was.musicalKey);
  const [person, setPerson] = useState(was.person);
  const [tagId, setTag] = useState(was.tag);
  // A tag deleted while it was picked doesn't hide everything.
  const tag = useLibrary((s) => (tagId ? s.tags.find((t) => t.id === tagId) : undefined));
  const tagFilter = tag?.id ?? null;
  useEffect(() => {
    views.set(place, { sort: manualSort, query, bpm, musicalKey, person, tag: tagId, role, first });
  }, [place, manualSort, query, bpm, musicalKey, person, tagId, role, first]);
  const [width, setWidth] = useState(900);
  const files = useDownloads((s) => s.files);
  const loaded = useLibrary((s) => s.loaded);
  const stems = useLibrary((s) => s.stems);
  const searchRef = useRef<InputRef>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  /** Clicked row: one click picks a song, a double-click plays it, Open (or Enter) shows its page. */
  const [selected, setSelected] = useState<string | null>(null);
  /** Select mode: clicks tick songs instead, for doing things to many at once. */
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);

  const openSearch = () => {
    searchAsked = 0;
    setSearchOpen(true);
    searchRef.current?.focus(); // now, so letters typed right after ⌘F land in it
    setTimeout(() => searchRef.current?.focus(), 0);
  };
  // ⌘F
  useEffect(() => {
    // Asked for on the way here (⌘F on a track page).
    const late = Date.now() - searchAsked < 3000 ? setTimeout(openSearch, 0) : undefined;
    const unsub = useTableUi.subscribe((s, prev) => s.focusNonce !== prev.focusNonce && openSearch());
    return () => {
      clearTimeout(late);
      unsub();
    };
  }, []);

  const visible = useMemo(() => {
    const list = filterTracks(tracks, { query, sort, bpm, musicalKey, person, tagFilter }, files);
    return top ? [...list.filter((t) => top.ids.has(t.id)), ...list.filter((t) => !top.ids.has(t.id))] : list;
  }, [tracks, query, sort, bpm, musicalKey, person, tagFilter, files, top]);
  const stemCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stems) if (s.parentId) m.set(s.parentId, (m.get(s.parentId) ?? 0) + 1);
    return m;
  }, [stems]);
  const hasTempoKey = given.some((t) => t.currentVersion?.bpm || t.currentVersion?.key);
  const same = useMemo(() => inCommon(given), [given]);
  const said = brief ? same : null;
  const hasProducers = !said?.producer && given.some((t) => t.producer);
  const hasPeople = hasProducers || !!said?.producer || given.some((t) => t.vocalist || t.artist);
  const filtered = !!(query || bpm || musicalKey || person !== null || tagFilter || only);
  // Who produced them has a column as long as there's room (else it's beside the name). The others then
  // go a little sooner, so the name isn't what pays for it.
  const more = hasProducers ? 80 : 0;
  const cols = {
    producer: !hasProducers || width < 600 ? 0 : width < 860 ? 108 : width < 1060 ? 136 : 176,
    type: brief ? sort.startsWith('type') && width >= 600 : width >= 900 + more,
    added: brief ? (sort === 'added' || sort === 'oldest') && width >= 600 : width >= 820 + more,
    tempo: width >= 680 + more,
    status: width >= 500,
    /** Songs that don't say who produced them ask for it. */
    ask: hasProducers && !isPhoneBrowser,
    saidProducer: !!said?.producer,
    saidTags: said?.tagIds ?? NONE,
  };
  const small = width < 500;
  const listRef = useRef<LinesRef>(null);
  const gutter = small ? 16 : 28;
  // What's left for the name decides how many tags show before "+2".
  const nameWidth = width - gutter * 2 - 90 - cols.producer - (cols.status ? 92 : 0) - (cols.tempo ? 132 : 0) - (cols.type ? 56 : 0) - (cols.added ? 84 : 0) - (isPhoneBrowser ? 0 : STAR_W);
  // What's left for the name and its tags, in steps so that resizing doesn't redraw every row for each pixel.
  const titleRoom = Math.floor((nameWidth - 96) / 16) * 16;

  const [look, setLook] = useListLook(path);
  const tiles = look.covers ? tilesIn(width - gutter * 2) : null;
  const across = tiles?.count ?? 1;
  /** The page from top to bottom: one or more songs on a line. */
  const lines = useMemo(() => {
    const all: { from: number; to: number }[] = [];
    for (let i = 0; i < visible.length; i += across) all.push({ from: i, to: Math.min(visible.length, i + across) });
    return all;
  }, [visible, across]);
  const lineH = tiles?.height ?? ROW_H;
  const heights = useMemo(() => lines.map(() => lineH), [lines, lineH]);
  const lineOf = (song: number) => Math.floor(song / across);

  // With shuffle on, this starts on a random song (and Next keeps picking at random).
  const playAll = () => {
    if (visible.length) void usePlayer.getState().playTracks(visible.map((t) => t.id), undefined, useUi.getState().path);
  };

  /** A row was dropped into the gap above row `gap`. */
  const dropAt = (id: string, gap: number) => {
    const ids = visible.map((t) => t.id);
    // Taking it out first closes the gap it left above.
    onOrder?.(moveTo(ids, id, gap > ids.indexOf(id) ? gap - 1 : gap));
  };

  // Only songs still in this list count (one may have been deleted or filtered away).
  const pickedIds = useMemo(() => {
    const here = new Set(visible.map((t) => t.id));
    return picked.filter((id) => here.has(id));
  }, [picked, visible]);
  const startSelecting = () => {
    setSelecting(true);
    setPicked(selected ? [selected] : []);
    setAnchor(selected);
  };
  const stopSelecting = () => {
    setSelecting(false);
    setPicked([]);
    setAnchor(null);
  };
  /** Shift-click ticks everything between the last click and this one. */
  const toggle = (id: string, range: boolean) => {
    const ids = visible.map((t) => t.id);
    if (range && anchor && ids.includes(anchor)) {
      const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
      setPicked((p) => [...new Set([...p, ...ids.slice(a, b + 1)])]);
    } else setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    setAnchor(id);
  };
  /** Shift-click outside select mode: start selecting, with everything from the clicked row to this one. */
  const pickRange = (id: string) => {
    const ids = visible.map((t) => t.id);
    const from = selected ? ids.indexOf(selected) : -1;
    if (from < 0) return setSelected(id);
    const [a, b] = [from, ids.indexOf(id)].sort((x, y) => x - y);
    setSelecting(true);
    setPicked(ids.slice(a, b + 1));
    setAnchor(selected);
  };
  /** Right-click on a picked song (with others picked): the actions for all of them. */
  const bulkMenu = () =>
    openBulkMenu(pickedIds, {
      extra: (bulkActions?.(pickedIds, stopSelecting) ?? []).map((a) => ({ label: a.label, icon: a.icon, onPress: a.onPress, destructive: a.danger })),
      done: stopSelecting,
    });
  const allPicked = !!visible.length && pickedIds.length === visible.length;
  const pickAll = () => setPicked(allPicked ? [] : visible.map((t) => t.id));

  /** The arrow keys go to the song beside, above or below the picked one. Without one: to the first or last you can see. */
  const step = (x: number, y: number) => {
    const list = listRef.current;
    if (!list || !visible.length) return;
    const at = visible.findIndex((t) => t.id === selected);
    let to = at + x;
    if (at < 0) {
      const [first, last] = list.inView();
      const seen = lines.slice(first, last + 1);
      const line = x + y > 0 ? seen[0] : seen[seen.length - 1];
      to = line ? (x + y > 0 ? line.from : line.to - 1) : 0;
    } else if (y) {
      const now = lineOf(at);
      const line = lines[now + y];
      to = line ? Math.min(line.from + at - lines[now]!.from, line.to - 1) : at;
    }
    to = Math.max(0, Math.min(visible.length - 1, to));
    setSelected(visible[to]!.id);
    arrowed();
    // A button clicked before still has the focus, and would take Enter for itself.
    (document.activeElement as HTMLElement | null)?.blur();
    list.show(lineOf(to));
  };

  // Enter (also with ⌘ or ⇧) is for the song you point at, else the picked one. S starts and ends select mode; in there ⌘A ticks everything and Escape leaves too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const { dialog, settings } = useUi.getState();
      if ((el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) || dialog || settings || usePalette.getState().asked || useTabs.getState().listening) return;
      if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (e.repeat) return;
        // What was clicked last still has the focus: a key would draw its frame.
        (document.activeElement as HTMLElement | null)?.blur();
        if (selecting) stopSelecting();
        else if (visible.length) startSelecting();
      } else if (selecting) {
        if (e.key === 'Escape') stopSelecting();
        else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
          e.preventDefault();
          setPicked(visible.map((t) => t.id));
        }
      } else if (e.key === 'Enter' && !e.altKey && !e.isComposing) {
        // A button you went to with the Tab key comes first.
        if (el && el !== document.body && el.matches(':focus-visible')) return;
        // Not one that was deleted or filtered away since you picked it.
        const at = visible.findIndex((t) => t.id === selected);
        const row = pointedRow() ?? (at < 0 ? null : rowOf(visible, at));
        if (!row) return;
        e.preventDefault();
        e.stopPropagation(); // nor the button that was clicked last
        if (!e.repeat) rowKey(e, row);
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp' || (tiles && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) && !isPhoneBrowser && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        // Something with arrow keys of its own.
        if (el?.closest('[role=slider],[role=listbox],[role=menu],select')) return;
        e.preventDefault();
        step(e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0);
      } else if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const searching = searchOpen || !!query;
  /** Clicked once more it shows everything again. */
  const pickTag = (id: string) => setTag((t) => (t === id ? null : id));
  /** Without the columns to click on. */
  const otherSorts: Sort[] = [...(look.covers ? (['status', ...(hasTempoKey ? (['bpm', 'key'] as const) : []), ...(hasProducers ? (['producer'] as const) : [])] as const) : []), ...(look.covers || brief ? (['type'] as const) : [])];
  const head = (column: SortColumn) => ({ column, sort, onPress: () => setSort(nextSort(column, sort, manual)) });

  const length = longTime(same.ms);
  const about = subtitle ?? [`${given.length} ${given.length === 1 ? 'song' : 'songs'}`, length].filter(Boolean).join(' · ');
  const coverSize = small ? 208 : 132;
  /** On a phone a collection looks like an album, as in the app. */
  const album = small && !!cover;
  const lookSwitch = <LookSwitch covers={look.covers} onChange={(covers) => setLook({ covers })} />;

  const heading = (
    <>
      <Animated.View style={[styles.titleRow, album ? styles.album : cover ? styles.coverRow : small ? styles.titleSmall : styles.titleBig, enter]}>
        {cover?.(coverSize)}
        {icon ? <View style={[styles.mark, small && { height: styles.nameSmall.lineHeight }]}>{icon}</View> : null}
        <View style={album ? { alignItems: 'center', marginTop: 4 } : { flex: 1, minWidth: 0 }}>
          <Text numberOfLines={cover ? 2 : 1} style={[styles.title, small && styles.nameSmall, album && { textAlign: 'center' }]}>
            {title}
          </Text>
          <View style={[styles.about, album && { justifyContent: 'center' }]}>
            <Text style={[styles.subtitle, !!color && { color: 'rgba(255,255,255,0.72)' }]}>
              {about}
              {said?.producer ? ` · Produced by ${said.producer}` : ''}
            </Text>
            {said?.tagIds.length ? <RowTags ids={said.tagIds} room={600} max={160} /> : null}
          </View>
        </View>
        {actions ? (
          <OnColor value={!!color}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>{actions}</View>
          </OnColor>
        ) : null}
        {small && !album ? lookSwitch : null}
      </Animated.View>
      {banner}
    </>
  );

  const bar = (
      <View style={{ paddingTop: 10 }}>
        {selecting ? (
          <BulkBar
            count={pickedIds.length}
            allPicked={allPicked}
            compact={width < 760}
            small={small}
            onPickAll={pickAll}
            onDone={stopSelecting}
            actions={[
              { label: 'Play', icon: <Play size={12} color={colors.text} fill={colors.text} strokeWidth={0} />, onPress: () => bulkPlay(pickedIds), hint: 'Play the picked songs' },
              { label: 'Add to collection', icon: <ListPlus size={13} color={colors.text} strokeWidth={2} />, onPress: () => openAddToCollection(pickedIds), hint: 'Add the picked songs to a collection' },
              { label: 'Tags', icon: <Tag size={12} color={colors.text} strokeWidth={2} />, onPress: () => openBulkTags(pickedIds), hint: 'Tag the picked songs' },
              { label: 'Status', icon: <View style={styles.statusIcon} />, onPress: () => openBulkStatus(pickedIds), hint: 'Change the status of the picked songs' },
              ...(bulkActions?.(pickedIds, stopSelecting) ?? []),
              { label: 'More', icon: <MoreHorizontal size={14} color={colors.text} strokeWidth={2} />, onPress: bulkMenu, hint: 'More for the picked songs' },
              {
                label: 'Delete',
                danger: true,
                hint: 'Delete the picked songs',
                icon: <Trash2 size={12} color={colors.danger} strokeWidth={2} />,
                onPress: () => void bulkDelete(pickedIds).then((gone) => gone && stopSelecting()),
              },
            ]}
          />
        ) : (
          <View style={[styles.toolbar, { flexWrap: 'wrap' }, width < 360 && { columnGap: 2 }]}>
            <Pressable onPress={playAll} disabled={!visible.length} accessibilityLabel="Play" {...dom({ title: 'Play these songs' })} style={[styles.play, !visible.length && { opacity: 0.4 }]}>
              <Play size={15} color={colors.accentText} fill={colors.accentText} strokeWidth={0} style={{ marginLeft: 2 }} />
            </Pressable>
            <ShuffleButton />
            {/* A magnifying glass that grows into the search field, taking the free space. */}
            <View style={[styles.search, searching && { flexGrow: 1, minWidth: 132 }]}>
              <Field
                ref={searchRef}
                value={query}
                onChangeText={setQuery}
                placeholder={searching ? `Search  ${modKey}F` : ''}
                tabIndex={searching ? 0 : -1}
                onBlur={() => !query && setSearchOpen(false)}
                onKeyPress={(e) => {
                  if ((e.nativeEvent as unknown as KeyboardEvent).key === 'Escape') {
                    setQuery('');
                    setSearchOpen(false);
                    searchRef.current?.blur();
                  }
                }}
                style={[
                  { paddingLeft: 30, height: 30, fontSize: 12.5, width: '100%', backgroundColor: colors.surface },
                  !searching && { backgroundColor: 'transparent', borderColor: 'transparent' },
                  fade,
                ]}
              />
              {searching ? (
                <View pointerEvents="none" style={{ position: 'absolute', left: 9, top: 9 }}>
                  <Search size={12} color={colors.textFaint} strokeWidth={2} />
                </View>
              ) : (
                <Pressable
                  onPress={openSearch}
                  accessibilityLabel={`Search (${modKey}F)`}
                  {...({ dataSet: { hint: `Search (${modKey}F)` } } as object)}
                  style={({ hovered }: { hovered?: boolean }) => [styles.searchIcon, hovered && { backgroundColor: colors.surfaceHigh }]}>
                  <Search size={15} color={colors.textDim} strokeWidth={1.9} />
                </Pressable>
              )}
              {query ? (
                <View style={{ position: 'absolute', right: 3, top: 3 }}>
                  <IconButton label="Clear search" size={24} onPress={() => setQuery('')}>
                    <X size={12} color={colors.textDim} />
                  </IconButton>
                </View>
              ) : null}
            </View>
            {personal ? <ToolPill menu bare={small} label={only?.label ?? 'Role'} hint="Only what they produced, or have vocals on" active={!!only} onPress={() => ui.actions({ title: 'Role', actions: [{ label: 'Any', selected: !only, onPress: () => setRole(null) }, ...roles.map((r, i) => ({ label: `${r.label} · ${r.ids.size}`, separatorBefore: !i, selected: r === only, onPress: () => setRole(r.id) }))] })} /> : null}
            {hasTempoKey || bpm || musicalKey ? (
              <>
                <ToolPill menu bare={small} label={bpm ? bpmLabel(bpm) : 'BPM'} hint="Only songs in a BPM range" active={!!bpm} onPress={() => openBpmFilter(bpm, setBpm)} />
                <ToolPill menu bare={small} label={musicalKey ? keyLabel(musicalKey) : 'Key'} hint="Only songs in a certain key" active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, setMusicalKey)} />
              </>
            ) : null}
            {/* (No room for it beside someone's Role.) */}
            {(hasPeople && !(small && personal)) || person !== null ? (
              <ToolPill menu bare={small} label={small && person === null ? '' : personFilterLabel(person)} hint="Only songs someone is part of" icon={small ? <UserRound size={13} color={person === null ? colors.textDim : colors.accentText} strokeWidth={2} /> : undefined} active={person !== null} onPress={() => openPersonFilter(tracks, person, setPerson)} />
            ) : null}
            {tag ? <ToolPill clears label={tag.name} hint="Show all songs again" color={tag.color} active onPress={() => setTag(null)} /> : null}
            <View style={[{ flexGrow: searching ? 0 : 1, flexBasis: 0 }, grow]} />
            <QuietButton
              label="Select"
              iconOnly={small}
              title={`Pick songs to change several at once${isPhoneBrowser ? '' : ' (S)'}`}
              icon={<CircleCheck size={12} color={colors.textDim} strokeWidth={2} />}
              onPress={startSelecting}
              disabled={!visible.length}
            />
            <QuietButton
              label="Sort by"
              iconOnly={small}
              title={`Sorted by ${(top?.first ?? SORT_ALL[sort]).toLowerCase()}`}
              icon={<ArrowUpDown size={12} color={colors.textDim} strokeWidth={2} />}
              onPress={() =>
                ui.actions({
                  title: 'Sort by',
                  actions: [
                    ...[...(manual ? (['manual'] as const) : []), ...sortChoices(sort), ...otherSorts.filter((s) => s !== sort)].map((s) => ({ label: SORT_ALL[s], selected: !top && s === inMenu(sort), onPress: () => setSort(s) })),
                    ...roles.map((r, i) => ({ label: r.first, separatorBefore: !i, selected: r === top, onPress: () => setFirst(r.id) })),
                    ...(album ? [{ label: 'Show as covers', icon: <LayoutGrid {...ic} />, separatorBefore: true, selected: look.covers, onPress: () => setLook({ covers: !look.covers }) }] : []),
                  ],
                })
              }
            />
            {small ? null : lookSwitch}
          </View>
        )}
        {look.covers ? <View style={{ height: 6 }} /> : <View style={[styles.colHead, !!color && { borderBottomColor: 'rgba(255,255,255,0.1)' }]}>
          <Text style={[styles.colText, { width: NUM_W, textAlign: 'center' }]}>#</Text>
          <View style={[styles.colCell, { flex: 1, justifyContent: 'flex-start', paddingLeft: 52 }]}>
            <ColumnHead label="Title" {...head('title')} />
          </View>
          {cols.producer ? (
            <View style={[styles.colCell, { width: cols.producer }]}>
              <ColumnHead label={producerHead(cols.producer)} {...head('producer')} />
            </View>
          ) : null}
          {cols.status ? (
            <View style={[styles.colCell, { width: 92 }]}>
              <ColumnHead label="Status" {...head('status')} />
            </View>
          ) : null}
          {cols.tempo ? (
            <View style={[styles.colCell, { width: 132, gap: 4 }]}>
              <ColumnHead caretFirst label="BPM" {...head('bpm')} />
              <Text style={styles.colText}>·</Text>
              <ColumnHead label="Key" {...head('key')} />
            </View>
          ) : null}
          {cols.type ? (
            <View style={[styles.colCell, { width: 56 }]}>
              <ColumnHead label="Type" {...head('type')} />
            </View>
          ) : null}
          {cols.added ? (
            <View style={[styles.colCell, { width: 84 }]}>
              <ColumnHead label="Added" {...head('added')} />
            </View>
          ) : null}
          {isPhoneBrowser ? null : <View style={{ width: STAR_W }} />}
          <View style={[styles.colCell, { width: 48 }]}>
            <ColumnHead caretFirst label="Time" {...head('time')} />
          </View>
          <View style={{ width: 30 }} />
        </View>}
      </View>
  );

  const item = (i: number) => {
    const track = visible[i]!;
    return {
      track,
      index: i,
      list: visible,
      extra: rowActions?.(track, i),
      selected: selecting ? pickedIds.includes(track.id) : selected === track.id,
      selecting,
      onSelect: selecting ? toggle : setSelected,
      onRange: selecting ? undefined : pickRange,
      onBulkMenu: selecting && pickedIds.length > 1 && pickedIds.includes(track.id) ? bulkMenu : undefined,
    };
  };

  const drawLine = (n: number) => {
    const l = lines[n]!;
    if (tiles)
      return (
        <View style={[styles.tiles, { height: lineH }]}>
          {visible.slice(l.from, l.to).map((t, i) => (
            <SongTile key={t.id} width={tiles.width} {...item(l.from + i)} />
          ))}
        </View>
      );
    const at = item(l.from);
    const row = (
      <Row
        {...at}
        cols={cols}
        stemCount={stemCounts.get(at.track.id) ?? 0}
        titleRoom={titleRoom}
        tight={nameWidth < 300}
        last={l.from === visible.length - 1}
        onGap={onOrder && sort === 'manual' && !filtered && !selecting ? dropAt : undefined}
        onTag={selecting || isPhoneBrowser ? undefined : pickTag}
      />
    );
    return isPhoneBrowser ? (
      <SwipeToQueue id={at.track.id} off={selecting || !!at.track.onlyOn}>
        {row}
      </SwipeToQueue>
    ) : (
      row
    );
  };

  return (
    <Lines
      ref={listRef}
      place={place}
      heights={heights}
      line={drawLine}
      keyOf={(n) => visible[lines[n]!.from]!.id}
      top={heading}
      bar={bar}
      behind={color ? <View pointerEvents="none" style={[styles.fade, album && { height: 350 }, { backgroundImage: topFade(color) } as object]} /> : null}
      empty={
        loaded ? (
          filtered ? (
            <Text variant="caption" style={{ padding: 16 }}>
              No songs match.
            </Text>
          ) : (
            empty
          )
        ) : null
      }
      footer={footer}
      gutter={gutter}
      onWidth={setWidth}
    />
  );
}

/** The color of a collection's cover, gone where its songs start. */
const topFade = (color: string) => `linear-gradient(${[[0.62, 0], [0.5, 35], [0.3, 62], [0.1, 84], [0, 100]].map(([share, at]) => `${over(color, share!)} ${at}%`).join(', ')})`;
const NONE: string[] = [];

/** The song's number, or what takes its place. */
const NUM_W = 28;
/** The star, before the time. */
const STAR_W = 30;
const producerHead = (width: number) => (width < 130 ? 'Producer' : 'Produced by');

const Row = memo(function Row({
  track,
  index,
  list,
  cols,
  stemCount,
  titleRoom,
  tight,
  extra,
  last,
  onGap,
  selected,
  selecting,
  onSelect,
  onRange,
  onTag,
  onBulkMenu,
}: SongItemProps & {
  cols: { /** Its width; 0 without one. */ producer: number; type: boolean; added: boolean; tempo: boolean; status: boolean; ask: boolean; /** What the top of the page says already, for all of them. */ saidProducer: boolean; saidTags: string[] };
  stemCount: number;
  /** How many tags to show before the rest become a number. */
  titleRoom: number;
  /** Little space for the name: smaller marks beside it. */
  tight: boolean;
  last: boolean;
  /** Clicking one of its tags shows only songs with that. */
  onTag?: (id: string) => void;
}) {
  const { events, hover, isCurrent, playing, away, play, menu } = useSongItem({ track, index, list, extra, onGap, selected, selecting, onSelect, onRange, onBulkMenu });
  const parent = useLibrary((s) => (track.parentId ? s.tracks.find((t) => t.id === track.parentId) : undefined));
  const v = track.currentVersion;
  const type = fileType(track);
  const people = cols.saidProducer ? [] : producersOf(track);
  const tagIds = cols.saidTags.length ? track.tagIds.filter((id) => !cols.saidTags.includes(id)) : track.tagIds;
  // The name comes first: tags get what these leave.
  const prodMax = isPhoneBrowser || cols.producer || !people.length || titleRoom < 180 ? 0 : tight ? 84 : Math.min(190, Math.round(titleRoom * 0.4));
  const askHere = cols.ask && !cols.producer && !people.length && titleRoom >= 140;
  const prodWidth = askHere ? 40 : prodMax && Math.min(prodMax, 24 + (tight ? 0 : 30) + people.join(', ').length * 6) + 10;

  /** Where a dragged row would land: a line above this row, or below the last one. */
  const line = useTrackDrag((s) => (!onGap || s.gap == null ? null : s.gap === index ? 'above' : last && s.gap === index + 1 ? 'below' : null));

  return (
    <View {...events} style={[styles.row, selected ? { backgroundColor: selecting ? '#242428' : colors.surfaceHigh } : isCurrent ? { backgroundColor: playingBg } : hover ? { backgroundColor: colors.hover } : null]}>
      {line ? <View pointerEvents="none" style={[styles.dropLine, line === 'above' ? { top: -1 } : { bottom: -1 }]} /> : null}
      <View style={{ width: NUM_W, alignItems: 'center' }}>
        {selecting ? (
          <Animated.View style={tickIn}>
            <View style={[styles.tick, selected ? styles.tickOn : hover && { borderColor: colors.textDim }]}>
              {selected ? <Check size={11} color={colors.accentText} strokeWidth={3} /> : null}
            </View>
          </Animated.View>
        ) : hover && !away ? (
          <IconButton label={`Play ${track.title}`} size={22} onPress={play}>
            <Play size={12} color={colors.text} fill={colors.text} strokeWidth={0} />
          </IconButton>
        ) : playing ? (
          <Volume2 size={13} color={colors.on} strokeWidth={2} />
        ) : (
          <Text style={[styles.num, isCurrent && { color: colors.on }]}>{index + 1}</Text>
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 10, paddingRight: 12, opacity: away ? 0.5 : 1 }}>
        <Cover title={track.title} url={track.coverUrl} size={32} radius={5} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 13, color: isCurrent ? colors.on : colors.text }}>
              {track.title}
            </Text>
            {isPhoneBrowser ? <FavoriteMark track={track} /> : null}
            <DownloadBadge track={track} size={12} />
            {stemCount ? (
              <View style={styles.chip}>
                <Layers size={10} color={colors.textDim} strokeWidth={2} />
                <Text style={styles.chipText}>{tight ? stemCount : stemCountLabel(stemCount)}</Text>
              </View>
            ) : null}
            {tagIds.length ? <RowTags ids={tagIds} room={titleRoom - prodWidth - Math.min(track.title.length * 7.5, titleRoom * 0.55) - (stemCount ? (tight ? 40 : 70) : 0)} max={tight ? 72 : 120} onPick={onTag} /> : null}
          </View>
          {parent || away ? (
            <Text numberOfLines={1} style={{ fontSize: 11, color: away ? colors.textDim : colors.textFaint, marginTop: 1 }}>
              {away ? awayLabel(track) : `Stem of ${parent!.title}`}
            </Text>
          ) : null}
        </View>
        {away ? null : prodMax ? <ProducerPill track={track} max={prodMax} short={tight} edit={!selecting} /> : askHere ? <AddProducer track={track} off={selecting} /> : null}
      </View>
      {cols.producer ? (
        <View style={{ width: cols.producer, alignItems: 'center' }}>
          {away ? null : people.length ? <ProducerPill track={track} max={cols.producer - 14} short edit={!selecting} /> : <AddProducer track={track} off={selecting} />}
        </View>
      ) : null}
      {cols.status ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 92, color: track.parentId || away ? colors.textFaint : statusInk(track.status) }]}>
          {away || (track.status === 'none' && !track.parentId) ? '–' : track.parentId ? 'Stem' : statusLabel(track.status)}
        </Text>
      ) : null}
      {cols.tempo ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 132 }]}>
          {tempoKeyText(v) || '–'}
        </Text>
      ) : null}
      {cols.type ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 56 }]}>
          {type ? `.${type}` : '–'}
        </Text>
      ) : null}
      {cols.added ? (
        <Text numberOfLines={1} style={[styles.cell, { width: 84 }]}>
          {away ? '–' : fmtDate(track.createdAt)}
        </Text>
      ) : null}
      {isPhoneBrowser ? null : (
        <View style={{ width: STAR_W, alignItems: 'center' }}>
          {canFavorite(track) && (track.favoriteAt || (hover && !selecting)) ? <FavoriteButton track={track} size={24} iconSize={14} color={colors.textDim} quiet /> : null}
        </View>
      )}
      <Text style={[styles.cell, { width: 48, fontVariant: ['tabular-nums'] }]}>{formatDuration(v?.durationMs)}</Text>
      <View style={{ width: 30, alignItems: 'flex-end' }}>
        {(hover || isPhoneBrowser) && !selecting ? (
          <IconButton label={`Options for ${track.title}`} size={isPhoneBrowser ? 34 : 24} onPress={menu}>
            <MoreHorizontal size={isPhoneBrowser ? 18 : 14} color={colors.textDim} />
          </IconButton>
        ) : null}
      </View>
    </View>
  );
});

/** A song's tags beside its name, as many as fit in `room` pixels (always at least one). Long ones are cut short, and the rest become "+2" (hover lists them all). */
function RowTags({ ids, room, max, onPick }: { ids: string[]; room: number; max: number; onPick?: (id: string) => void }) {
  const all = useLibrary((s) => s.tags);
  const tags = ids.map((id) => all.find((t) => t.id === id)).filter((t) => !!t);
  if (!tags.length) return null;
  // Widths are estimated from the letters: measuring every row would cost a second layout pass.
  let shown = 0;
  let used = 0;
  for (const t of tags) {
    used += Math.min(max, 28 + t.name.length * 6.5) + 6;
    if (used + (shown + 1 < tags.length ? 20 : 0) > room) break;
    shown++;
  }
  if (!shown) return null;
  return (
    <View {...({ dataSet: { hint: tags.map((t) => t.name).join(', ') } } as object)} style={styles.tags}>
      {tags.slice(0, shown).map((t) => (
        <RowTag key={t.id} tag={t} max={max} onPick={onPick} />
      ))}
      {tags.length > shown ? <Text style={[styles.chipText, { flexShrink: 0 }]}>+{tags.length - shown}</Text> : null}
    </View>
  );
}

/** Pointed at, it fills with its color; clicked, the list shows only songs with it. */
function RowTag({ tag, max, onPick }: { tag: TagType; max: number; onPick?: (id: string) => void }) {
  const [hover, setHover] = useState(false);
  const lit = hover && !!onPick;
  const events = onPick
    ? {
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onPointerDown: (e: PointerEvent) => e.stopPropagation(), // not a drag of the song
        onClick: (e: MouseEvent) => {
          e.stopPropagation(); // nor a click on it
          if (e.detail < 2) onPick(tag.id);
        },
        role: 'button',
        'aria-label': `Only songs tagged ${tag.name}`,
      }
    : {};
  return (
    <View {...dom(events)} style={[styles.chip, styles.tag, tagFade, { maxWidth: max }, lit && { backgroundColor: tag.color }]}>
      <View style={[{ width: 6, height: 6, borderRadius: 3, flexShrink: 0, backgroundColor: lit ? inkOn(tag.color) : tag.color }, tagFade]} />
      <Text numberOfLines={1} style={[styles.chipText, { flexShrink: 1, color: lit ? inkOn(tag.color) : '#B9B7B1' }, tagFade]}>
        {tag.name}
      </Text>
    </View>
  );
}

/** A column's name: click to sort by it, again to reverse, once more to stop. The caret shows which way it runs. */
function ColumnHead({ label, column, sort, caretFirst, onPress }: { label: string; /** No room for the caret behind the name. */ caretFirst?: boolean; column: SortColumn; sort: ListSort; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  const active = sort !== 'manual' && (COLUMN_SORTS[column] as readonly Sort[]).includes(sort);
  const Caret = active && !isDescending(sort) ? ChevronUp : ChevronDown;
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      accessibilityLabel={active ? `${label}, sorted: ${SORT_LABEL[sort]}` : `Sort by ${label}`}
      {...dom({ title: active ? `Sorted: ${SORT_LABEL[sort]}` : `Sort by ${label === 'BPM' ? label : label.toLowerCase()}` })}
      style={styles.colBtn}>
      <Text style={[styles.colText, (active || hover) && { color: colors.text }]}>{label}</Text>
      {/* Beside it, so the name stays where it is. */}
      {active ? (
        <View pointerEvents="none" style={[styles.caret, caretFirst ? { right: '100%', marginRight: 2 } : { left: '100%', marginLeft: 2 }]}>
          <Caret size={12} color={colors.text} strokeWidth={2.4} />
        </View>
      ) : null}
    </Pressable>
  );
}

/** Text button without a fill (until hovered), so it doesn't compete with real buttons. */
function QuietButton({ label, title, icon, iconOnly, disabled, onPress }: { label: string; title?: string; icon?: ReactNode; iconOnly?: boolean; disabled?: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: disabled ? undefined : onPress,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
        'aria-label': label,
        'aria-disabled': disabled,
        dataSet: title ? { hint: title } : undefined,
      })}
      style={[styles.quiet, hover && !disabled && { backgroundColor: colors.surfaceHigh }, disabled && { opacity: 0.4 }]}>
      {icon}
      {iconOnly ? null : <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: hover ? colors.text : colors.textDim }}>{label}</Text>}
    </View>
  );
}

/** Takes the toolbar's place in select mode: how many are ticked, then what to do with them. */
function BulkBar({
  count,
  allPicked,
  compact,
  small,
  actions,
  onPickAll,
  onDone,
}: {
  count: number;
  allPicked: boolean;
  compact: boolean;
  /** Room for the essentials only; everything else is in the More menu. */
  small: boolean;
  actions: BulkAction[];
  onPickAll: () => void;
  onDone: () => void;
}) {
  return (
    <View style={[styles.toolbar, styles.bulk]}>
      <IconButton label="Done selecting (S)" size={28} onPress={onDone}>
        <X size={14} color={colors.text} strokeWidth={2} />
      </IconButton>
      <Text style={styles.bulkCount}>{count ? `${count} selected` : 'Pick songs'}</Text>
      <QuietButton label={allPicked ? (small ? 'None' : 'Select none') : small ? 'All' : 'Select all'} title={`${modKey}A`} onPress={onPickAll} />
      <View style={{ flex: 1 }} />
      {(small ? actions.filter((a) => ['Tags', 'Status', 'More', 'Delete'].includes(a.label)) : actions).map((a) => (
        <BulkButton key={a.label} action={a} compact={compact} disabled={!count} />
      ))}
    </View>
  );
}

function BulkButton({ action, compact, disabled }: { action: BulkAction; compact: boolean; disabled: boolean }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: disabled ? undefined : action.onPress,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
        'aria-label': action.label,
        'aria-disabled': disabled,
        title: action.hint ?? action.label,
      })}
      style={[
        styles.bulkBtn,
        compact && { paddingHorizontal: 0, width: 28, justifyContent: 'center' },
        hover && !disabled && { backgroundColor: '#303036' },
        disabled && { opacity: 0.6 },
      ]}>
      {action.icon}
      {compact ? null : <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: action.danger ? colors.danger : colors.text }}>{action.label}</Text>}
    </View>
  );
}

/** `menu`: opens a panel under itself (chevron). */
function ToolPill({ label, hint, icon, active, menu, color, clears, bare, onPress }: { label: string; /** The tooltip, and what it's called when only its icon shows. */ hint?: string; icon?: ReactNode; active?: boolean; menu?: boolean; /** A tag's: it looks like that tag does when it's pointed at. */ color?: string; /** Pressing it takes the filter off. */ clears?: boolean; /** No room for the chevron. */ bare?: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  const ink = color ? inkOn(color) : colors.accentText;
  return (
    <View
      {...dom({ onClick: onPress, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), role: 'button', 'aria-label': label || hint, dataSet: { ...(menu ? { menuAnchor: 'left' } : null), hint } })}
      style={[styles.pill, active ? { backgroundColor: color ?? colors.text } : hover ? { backgroundColor: colors.surfaceHigh } : null]}>
      {icon}
      {color ? <View style={{ width: 7, height: 7, borderRadius: 4, flexShrink: 0, backgroundColor: ink }} /> : null}
      {label ? <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 12, color: active ? ink : colors.textDim }}>{label}</Text> : null}
      {menu && !bare ? <ChevronDown size={12} color={active ? colors.accentText : colors.textFaint} strokeWidth={2.2} style={{ marginRight: -3 }} /> : null}
      {clears ? <X size={12} color={ink} strokeWidth={2.4} style={{ marginRight: -3 }} /> : null}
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

/** Select mode: the circles slide in from the side. */
const tickIn = {
  animationName: { from: { opacity: 0, transform: [{ translateX: -16 }, { scale: 0.5 }] }, to: { opacity: 1, transform: [{ translateX: 0 }, { scale: 1 }] } },
  animationDuration: '180ms',
  animationTimingFunction: 'ease-out',
} as const;

const fade = { transitionProperty: 'background-color, border-color', transitionDuration: '180ms' } as object;
const tagFade = { transitionProperty: 'background-color, color', transitionDuration: '120ms' } as object;
const grow = { transitionProperty: 'flex-grow', transitionDuration: '240ms', transitionTimingFunction: 'cubic-bezier(.2,.8,.2,1)' } as object;

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', gap: 14, userSelect: 'none', WebkitUserSelect: 'none' } as object,
  titleBig: { alignItems: 'flex-end', paddingTop: 40, marginBottom: 10 },
  titleSmall: { alignItems: 'flex-end', paddingTop: 34, marginBottom: 10 },
  coverRow: { alignItems: 'flex-end', gap: 22, paddingTop: 22, marginBottom: 8 },
  album: { flexDirection: 'column', alignItems: 'center', gap: 12, paddingTop: 22, marginBottom: 10 },
  title: { fontFamily: fonts.bold, fontSize: 44, lineHeight: 50, letterSpacing: -1.5, color: colors.text },
  /** Beside the name, in the middle of its small letters. */
  mark: { alignSelf: 'flex-start', height: 50, paddingTop: 5, justifyContent: 'center' },
  nameSmall: { fontSize: 30, lineHeight: 35, letterSpacing: -0.9 },
  about: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 5, marginTop: 5 },
  subtitle: { fontSize: 13, color: colors.textDim },
  fade: { position: 'absolute', top: 0, left: 0, right: 0, height: 232 },
  tiles: { flexDirection: 'row', marginHorizontal: -TILE_PAD },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  play: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginRight: 2 },
  search: {
    flexBasis: 30,
    flexShrink: 1,
    minWidth: 30,
    marginLeft: 2,
    transitionProperty: 'flex-grow',
    transitionDuration: '240ms',
    transitionTimingFunction: 'cubic-bezier(.2,.8,.2,1)',
  } as object,
  searchIcon: { position: 'absolute', left: 0, top: 0, width: 30, height: 30, borderRadius: 6, alignItems: 'center', justifyContent: 'center', cursor: 'default' as 'auto' },
  quiet: { height: 26, borderRadius: 6, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 6, cursor: 'default' as 'auto' },
  bulk: { height: 32, backgroundColor: colors.surfaceHigh, borderRadius: 9, paddingLeft: 2, paddingRight: 4, gap: 4 },
  bulkCount: { fontFamily: fonts.semibold, fontSize: 12.5, color: colors.text, marginRight: 4 },
  bulkBtn: { height: 26, borderRadius: 6, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center', gap: 6, cursor: 'default' as 'auto' },
  statusIcon: { width: 9, height: 9, borderRadius: 5, borderWidth: 1.5, borderColor: colors.text },
  tick: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: colors.textFaint, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.text, borderColor: colors.text },
  pill: { maxWidth: 170, flexShrink: 1, height: 26, borderRadius: 13, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.surface, cursor: 'default' as 'auto' },
  colHead: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 28,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    userSelect: 'none',
    WebkitUserSelect: 'none',
  } as object,
  // Everything but the name is in the middle of its column.
  colCell: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  colBtn: { flexDirection: 'row', alignItems: 'center', height: 28, cursor: 'default' as 'auto' },
  caret: { position: 'absolute', top: 8 },
  colText: { fontFamily: fonts.medium, fontSize: 11, color: colors.textDim },
  row: { flexDirection: 'row', alignItems: 'center', height: ROW_H, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 7, cursor: 'default' as 'auto', userSelect: 'none', WebkitUserSelect: 'none' } as object,
  dropLine: { position: 'absolute', left: 8, right: 8, height: 2, borderRadius: 1, backgroundColor: colors.on },
  num: { fontSize: 12, color: colors.textFaint, fontVariant: ['tabular-nums'] },
  cell: { fontSize: 12, color: colors.textDim, textAlign: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 18, paddingHorizontal: 6, borderRadius: 5, backgroundColor: colors.surface },
  // Full size: the name beside them is what gets cut short.
  tags: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
  tag: { gap: 5, paddingHorizontal: 8, borderRadius: 9, backgroundColor: 'rgba(255,255,255,0.08)' },
  chipText: { fontFamily: fonts.medium, fontSize: 10.5, color: colors.textDim },
});
