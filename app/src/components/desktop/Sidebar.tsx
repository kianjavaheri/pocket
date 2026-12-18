import { shortKey, type Track } from '@shared/types';
import { router } from 'expo-router';
import { ArrowUpDown, FolderSync, ListTodo, MoreHorizontal, PanelLeft, Plus, Search, Settings, Shuffle, SquarePlus, Volume2, X } from 'lucide-react-native';
import { memo, useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, type TextInput, View } from 'react-native';

import Animated from 'react-native-reanimated';
import { create } from 'zustand';

import { openTagActions, openTrackActions } from '@/components/actions';
import { Avatar, Cover } from '@/components/Cover';
import { Field, IconButton, Text } from '@/components/primitives';
import { createTag } from '@/components/TagManager';
import { bpmLabel, openBpmFilter, openKeyFilter } from '@/components/tempoKeyFilter';
import { statusInk, statusLabel } from '@/components/trackBits';
import { UploadTray } from '@/components/UploadTray';
import { chooseWatchFolder, isDesktop, isMacDesktop, modKey, useWatcher } from '@/lib/desktop';
import { lastPlayed } from '@/lib/history';
import { type BpmRange, smartShuffle, type Sort, SORT_LABEL, useVisibleTracks } from '@/lib/libraryView';
import { pickAudio } from '@/lib/pick';
import { useAuth } from '@/stores/auth';
import { openTodoCount, useTodos } from '@/stores/todos';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui, useUi } from '@/stores/ui';
import { useUploads } from '@/stores/uploads';
import { colors, fonts, formatDuration } from '@/theme';
import { dom, dragRegion } from './dom';
import { TAB_BAR_HEIGHT } from './TabBar';
import { openTrackInNewTab, toggleSidebar } from './tabs';

type InputRef = React.ComponentRef<typeof TextInput>;

export const SIDEBAR_WIDTH = 280;

interface SidebarState {
  searching: boolean;
  query: string;
  tagFilter: string | null;
  sort: Sort;
  bpm: BpmRange | null;
  musicalKey: string | null;
}
export const useSidebar = create<SidebarState>(() => ({ searching: false, query: '', tagFilter: null, sort: 'recent', bpm: null, musicalKey: null }));

export async function importFiles() {
  const sources = await pickAudio(true);
  if (sources.length) useUploads.getState().enqueue(sources);
}

export function Sidebar({ style }: { style?: object }) {
  const { searching, query, tagFilter, sort, bpm, musicalKey } = useSidebar();
  const hasTempoKey = useLibrary((s) => s.tracks.some((t) => t.currentVersion?.bpm || t.currentVersion?.key));
  const tags = useLibrary((s) => s.tags);
  const loaded = useLibrary((s) => s.loaded);
  const total = useLibrary((s) => s.tracks.length);
  const visible = useVisibleTracks({ query, tagFilter, filter: 'all', sort, bpm, musicalKey });
  const searchRef = useRef<InputRef>(null);

  useEffect(() => {
    if (searching) setTimeout(() => searchRef.current?.focus(), 30);
  }, [searching]);

  const toggleSearch = () => useSidebar.setState(searching ? { searching: false, query: '' } : { searching: true });

  return (
    <View style={[styles.sidebar, style]}>
      <View style={[styles.header, { height: TAB_BAR_HEIGHT, paddingTop: isDesktop ? 4 : 0 }]} {...dragRegion}>
        {isMacDesktop ? <View style={{ width: 70 }} {...dragRegion} /> : <Text style={styles.brand}>Pocket</Text>}
        <IconButton label={`Hide sidebar (${modKey}\\)`} onPress={toggleSidebar}>
          <PanelLeft size={15} color={colors.textDim} strokeWidth={1.8} />
        </IconButton>
        <View style={{ flex: 1, alignSelf: 'stretch' }} {...dragRegion} />
        <IconButton label={`Search (${modKey}F)`} onPress={toggleSearch} active={searching}>
          <Search size={15} color={colors.textDim} strokeWidth={2} />
        </IconButton>
        <IconButton label="Import audio" onPress={() => void importFiles()}>
          <Plus size={17} color={colors.textDim} strokeWidth={2} />
        </IconButton>
      </View>

      <Animated.View
        style={{
          height: searching ? 44 : 0,
          opacity: searching ? 1 : 0,
          transform: [{ translateY: searching ? 0 : -6 }],
          overflow: 'hidden',
          paddingHorizontal: 10,
          transitionProperty: ['height', 'opacity', 'transform'],
          transitionDuration: 180,
          transitionTimingFunction: 'ease-out',
        }}>
        <View style={{ justifyContent: 'center', marginTop: 4 }}>
          <Field
            ref={searchRef}
            value={query}
            onChangeText={(q) => useSidebar.setState({ query: q })}
            placeholder="Search tracks"
            onKeyPress={(e) => (e.nativeEvent as unknown as KeyboardEvent).key === 'Escape' && toggleSearch()}
            style={{ paddingLeft: 30, backgroundColor: colors.surface }}
          />
          <View pointerEvents="none" style={{ position: 'absolute', left: 10 }}>
            <Search size={13} color={colors.textFaint} strokeWidth={2} />
          </View>
          {query ? (
            <View style={{ position: 'absolute', right: 4 }}>
              <IconButton label="Clear search" size={24} onPress={() => useSidebar.setState({ query: '' })}>
                <X size={12} color={colors.textDim} />
              </IconButton>
            </View>
          ) : null}
        </View>
      </Animated.View>

      <View style={styles.pills}>
        <Pill label="All" count={total} active={!tagFilter && !bpm && !musicalKey} onPress={() => useSidebar.setState({ tagFilter: null, bpm: null, musicalKey: null })} />
        {hasTempoKey || bpm || musicalKey ? (
          <>
            <Pill label={bpm ? bpmLabel(bpm) : 'BPM'} active={!!bpm} onPress={() => openBpmFilter(bpm, (r) => useSidebar.setState({ bpm: r }))} />
            <Pill label={musicalKey ? shortKey(musicalKey) : 'Key'} active={!!musicalKey} onPress={() => openKeyFilter(musicalKey, (k) => useSidebar.setState({ musicalKey: k }))} />
          </>
        ) : null}
        {tags.map((t) => (
          <Pill
            key={t.id}
            label={t.name}
            dot={t.color}
            active={tagFilter === t.id}
            onPress={() => useSidebar.setState({ tagFilter: tagFilter === t.id ? null : t.id })}
            onMenu={() => openTagActions(t.id)}
          />
        ))}
        <IconButton label="New tag" size={22} onPress={createTag}>
          <Plus size={12} color={colors.textFaint} strokeWidth={2.2} />
        </IconButton>
      </View>

      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{tagFilter ? tags.find((t) => t.id === tagFilter)?.name : query ? 'Results' : 'Tracks'}</Text>
        <View style={{ flex: 1 }} />
        {visible.length > 1 ? (
          <IconButton label="Shuffle" size={22} onPress={() => void usePlayer.getState().playTracks(smartShuffle(visible, lastPlayed).map((t) => t.id))}>
            <Shuffle size={12} color={colors.textFaint} strokeWidth={2} />
          </IconButton>
        ) : null}
        <IconButton
          label={`Sort: ${SORT_LABEL[sort]}`}
          size={22}
          onPress={() =>
            ui.actions({
              title: 'Sort by',
              actions: (Object.keys(SORT_LABEL) as Sort[]).map((s) => ({ label: SORT_LABEL[s], selected: s === sort, onPress: () => useSidebar.setState({ sort: s }) })),
            })
          }>
          <ArrowUpDown size={12} color={colors.textFaint} strokeWidth={2} />
        </IconButton>
      </View>

      <FlatList
        data={visible}
        keyExtractor={(t) => t.id}
        renderItem={({ item, index }) => <SidebarRow track={item} list={visible} index={index} />}
        ListHeaderComponent={<UploadTray />}
        ListEmptyComponent={
          loaded ? (
            <Text variant="caption" style={{ padding: 12, lineHeight: 18 }}>
              {query || tagFilter || bpm || musicalKey ? 'No matching tracks.' : 'Drop audio files anywhere in this window to upload them.'}
            </Text>
          ) : undefined
        }
        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}
        style={{ flex: 1 }}
      />

      <SidebarFooter />
    </View>
  );
}

const SidebarRow = memo(function SidebarRow({ track, list, index }: { track: Track; list: Track[]; index: number }) {
  const selected = useUi((s) => s.path === `/track/${track.id}`);
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);
  const [hover, setHover] = useState(false);
  const duration = formatDuration(track.currentVersion?.durationMs);

  const play = () => void usePlayer.getState().playTracks(list.map((t) => t.id), index);
  const openMenu = () =>
    openTrackActions(track, {
      withPlay: true,
      extra: [{ label: 'Open in new tab', icon: <SquarePlus size={20} color={colors.text} strokeWidth={1.6} />, onPress: () => openTrackInNewTab(track.id) }],
    });
  const events = dom({
    onClick: (e: MouseEvent) => {
      if (e.detail === 2) play();
      else if (e.detail === 1) {
        if (e.metaKey || e.ctrlKey) openTrackInNewTab(track.id);
        else router.push(`/track/${track.id}`);
      }
    },
    onAuxClick: (e: MouseEvent) => e.button === 1 && openTrackInNewTab(track.id),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      openMenu();
    },
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    role: 'button',
    'aria-label': track.title,
  });

  return (
    <View {...events} style={[styles.row, selected ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : null]}>
      <Cover title={track.title} url={track.coverUrl} size={30} radius={5} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: 13, color: isCurrent ? colors.accent : colors.text }}>
          {track.title}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 11, color: colors.textFaint, marginTop: 1 }}>
          <Text style={{ color: statusInk(track.status) }}>{statusLabel(track.status)}</Text>
          {duration ? ` · ${duration}` : ''}
        </Text>
      </View>
      {hover ? (
        <IconButton label={`Options for ${track.title}`} size={22} onPress={openMenu}>
          <MoreHorizontal size={14} color={colors.textDim} />
        </IconButton>
      ) : playing ? (
        <Volume2 size={13} color={colors.textDim} strokeWidth={2} style={{ marginRight: 4 }} />
      ) : null}
    </View>
  );
});

function Pill({ label, count, dot, active, onPress, onMenu }: { label: string; count?: number; dot?: string; active?: boolean; onPress: () => void; onMenu?: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: onPress,
        onContextMenu: onMenu
          ? (e: MouseEvent) => {
              e.preventDefault();
              onMenu();
            }
          : undefined,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
      })}
      style={[styles.pill, active ? { backgroundColor: colors.text } : hover ? { backgroundColor: colors.surfaceHigh } : null]}>
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} /> : null}
      <Text style={{ fontFamily: fonts.medium, fontSize: 11.5, color: active ? colors.accentText : colors.textDim }}>{label}</Text>
      {count !== undefined ? <Text style={{ fontSize: 11, color: active ? '#555' : colors.textFaint }}>{count}</Text> : null}
    </View>
  );
}

function SidebarFooter() {
  const user = useAuth((s) => s.user);
  const watcher = useWatcher();
  const onProfile = useUi((s) => s.path === '/profile');
  const onTodo = useUi((s) => s.path === '/todo');
  const todoCount = useTodos((s) => openTodoCount(s.items));
  const folderName = watcher.folder?.split(/[\\/]/).filter(Boolean).pop();
  useEffect(() => {
    void useTodos.getState().refresh();
  }, []);
  return (
    <View style={styles.footer}>
      <FooterRow
        icon={<ListTodo size={14} color={colors.textDim} strokeWidth={1.8} />}
        label="To-do"
        right={todoCount ? <Text style={{ fontSize: 11.5, color: colors.textFaint, fontVariant: ['tabular-nums'] }}>{todoCount}</Text> : undefined}
        active={onTodo}
        onPress={() => router.push('/todo')}
      />
      {isDesktop ? (
        <FooterRow
          icon={<FolderSync size={14} color={watcher.active ? '#9FD8A4' : colors.textFaint} strokeWidth={1.8} />}
          label={folderName ? `Watching ${folderName}` : 'Watch export folder…'}
          dim={!folderName}
          onPress={() => (folderName ? router.push('/profile') : void chooseWatchFolder())}
        />
      ) : null}
      <FooterRow
        icon={<Avatar name={user?.displayName ?? ''} size={20} />}
        label={user?.displayName ?? ''}
        right={<Settings size={13} color={colors.textFaint} strokeWidth={1.8} />}
        active={onProfile}
        onPress={() => router.push('/profile')}
      />
    </View>
  );
}

function FooterRow({ icon, label, right, dim, active, onPress }: { icon: React.ReactNode; label: string; right?: React.ReactNode; dim?: boolean; active?: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({ onClick: onPress, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), role: 'button' })}
      style={[styles.footerRow, active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : null]}>
      <View style={{ width: 20, alignItems: 'center' }}>{icon}</View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 12.5, color: dim ? colors.textDim : colors.text }}>
        {label}
      </Text>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: { width: SIDEBAR_WIDTH, backgroundColor: colors.panel, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 2 },
  brand: { fontFamily: fonts.bold, fontSize: 15, letterSpacing: -0.4, color: colors.text, paddingLeft: 6 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, alignItems: 'center' },
  pill: { height: 22, borderRadius: 11, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center', gap: 5, cursor: 'default' as 'auto', backgroundColor: colors.surface },
  sectionHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 10, height: 30, marginTop: 4 },
  sectionTitle: { fontFamily: fonts.semibold, fontSize: 11, color: colors.textFaint },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, height: 44, paddingHorizontal: 8, borderRadius: 7, cursor: 'default' as 'auto' },
  footer: { padding: 8, gap: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 32, paddingHorizontal: 8, borderRadius: 7, cursor: 'default' as 'auto' },
});
