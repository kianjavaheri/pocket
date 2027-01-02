import { TRACK_STATUSES, type Collection, type Track } from '@shared/types';
import { router } from 'expo-router';
import { AudioLines, ChevronDown, Folder, FolderSync, History, Layers, Library, ListTodo, MessageSquare, Plus, Search, Settings, Volume2 } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { openTagActions } from '@/components/actions';
import { CollectionCover, createCollection, openCollectionActions, playCollection } from '@/components/collections';
import { Avatar } from '@/components/Cover';
import { useFavorites } from '@/components/favorites';
import { addSongs } from '@/components/localSongs';
import { IconButton, Text } from '@/components/primitives';
import { personPath, songsWith } from '@/components/producers';
import { StatusIcon } from '@/components/StatusIcon';
import { createTag } from '@/components/TagManager';
import { UploadTray } from '@/components/UploadTray';
import { isDesktop, isMacDesktop, modKey } from '@/lib/desktop';
import { isPhoneBrowser } from '@/lib/device';
import { nameOf } from '@/lib/exportFiles';
import { chooseWatchFolder, useWatcher } from '@/lib/exportWatcher';
import { recentlyPlayed } from '@/lib/history';
import { filterTracks, useSort } from '@/lib/libraryView';
import { pickAudio } from '@/lib/pick';
import { useAuth } from '@/stores/auth';
import { useDownloads } from '@/stores/downloads';
import { useLibrary, useStemSuggestions } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { newComments, useComments } from '@/stores/comments';
import { useFolders } from '@/stores/folders';
import { openTodoCount, useTodos } from '@/stores/todos';
import { openPointCount } from '@/lib/points';
import { ui, useUi } from '@/stores/ui';
import { colors, fonts, playingBg } from '@/theme';
import { dom, dragRegion } from './dom';
import { TAB_BAR_HEIGHT, TOGGLE_END } from './TabBar';
import { HINTS, STATUS_HINTS } from './hints';
import { openPalette } from './paletteStore';
import { foldGroup, type SidebarGroup, useTabs } from './tabs';
import { focusListSearch } from './TrackTable';

export async function importFiles() {
  addSongs(await pickAudio(true));
}

/** Double-click: plays that page's songs, in the order it shows them. */
const playPage = (path: string, songs: Track[]) => {
  const list = filterTracks(songs, { sort: useSort.getState().sort }, useDownloads.getState().files).filter((t) => t.currentVersion);
  if (list.length) void usePlayer.getState().playTracks(list.map((t) => t.id), undefined, path);
  else ui.toast('There’s nothing to play there yet.');
};
export const playAllSongs = () => playPage('/', useLibrary.getState().tracks);
export const playStatus = (id: string) => playPage(`/status/${id}`, useLibrary.getState().tracks.filter((t) => t.status === id));
export const playTag = (id: string) => {
  const { tracks, stems } = useLibrary.getState();
  playPage(`/tag/${id}`, [...tracks, ...stems].filter((t) => t.tagIds.includes(id)));
};
export const playPerson = (name: string) => playPage(personPath(name), songsWith(name, useLibrary.getState()));
export const playRecent = () => {
  const ids = recentlyPlayed().slice(0, 100);
  if (ids.length) void usePlayer.getState().playTracks(ids, undefined, '/recent');
};

/** Whether what's on was started from this page (not just whether the song is in it). */
export const usePlayingFrom = (path: string) => usePlayer((s) => (s.from === path && s.queue.length ? (s.playing || s.buffering ? 'playing' : 'paused') : null));
const Playing = ({ state }: { state: 'playing' | 'paused' | null }) => (state === 'playing' ? <Volume2 size={12} color={colors.on} strokeWidth={2.2} /> : null);

export function goTo(path: string) {
  useTabs.setState({ listening: false }); // also when this is the page under it
  router.push(path as '/');
}
/** ⌘L */
export const goToLibrary = () => goTo('/');

/** ⌘F: search the list on screen, or the whole library from a track page. */
export function searchLibrary() {
  const path = useUi.getState().path;
  const onList = path === '/' || /^\/(status|tag|person\/[^/]+$|collections\/[^/]+$)/.test(path) || path === '/recent';
  focusListSearch(); // a list that isn't on screen yet picks this up when it appears
  if (!onList) router.push('/');
}

/** What there is to go to, for the sidebar and the rail. */
export function useDestinations(onNavigate?: () => void) {
  const songs = useLibrary((s) => s.tracks);
  const tags = useLibrary((s) => s.tags);
  const collections = useLibrary((s) => s.collections);
  const favorites = useFavorites();
  const todoCount = useTodos((s) => openTodoCount(s.items)) + useLibrary(openPointCount);
  const review = useStemSuggestions().length;
  const anyFolders = useFolders((s) => s.maps.length > 0);
  const anyComments = useComments((s) => s.items.length > 0);
  const commentCount = useComments(newComments);

  useEffect(() => {
    void useTodos.getState().refresh();
    if (!isDesktop) void useFolders.getState().refresh();
  }, []);

  const statusCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of songs) m.set(t.status, (m.get(t.status) ?? 0) + 1);
    return m;
  }, [songs]);
  const tagCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of songs) for (const id of t.tagIds) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [songs]);
  const sortedCollections = useMemo(() => [...collections].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })), [collections]);

  /** Tabs are for songs: a place is shown without one, and they stay as they are. */
  const nav = (path: string) => () => {
    goTo(path);
    onNavigate?.();
  };
  /** A phone has no room for the bar that finds everything: there it's the library's own search. */
  const search = () => {
    onNavigate?.();
    if (!isPhoneBrowser) return openPalette();
    useTabs.setState({ listening: false });
    searchLibrary();
  };
  return { songs, tags, collections: sortedCollections, favorites, todoCount, review, anyFolders, anyComments, commentCount, statusCounts, tagCounts, nav, search };
}

/**
 * Desktop navigation. Library sits on top as the main destination; the views below it (files, to-do,
 * recently played, statuses, tags) give everyone something useful here even before they make a
 * collection, and collections follow.
 */
export function Sidebar({ style, onNavigate, hideToggle }: { style?: object; onNavigate?: () => void; hideToggle?: boolean }) {
  const { songs, tags, collections, favorites, todoCount, review, anyFolders, anyComments, commentCount, statusCounts, tagCounts, nav, search } = useDestinations(onNavigate);
  const folded = useTabs((s) => s.folded);
  const ic = (Icon: typeof Library) => <Icon size={15} color={colors.textDim} strokeWidth={1.8} />;
  /** What's made is seen. */
  const make = (id: SidebarGroup, fn: () => void) => () => {
    foldGroup(id, false);
    fn();
  };

  return (
    <View style={[styles.sidebar, style]}>
      <View style={[styles.header, { height: TAB_BAR_HEIGHT, paddingTop: isDesktop && !isMacDesktop ? 4 : 0 }]} {...dragRegion}>
        {/* On one line: on a Mac the window's own buttons, then the sidebar's (SidebarButton in TabBar.tsx), then the name. */}
        {hideToggle && !isMacDesktop ? null : <View style={{ width: (hideToggle ? 78 : TOGGLE_END) - 10 }} {...dragRegion} />}
        <Text numberOfLines={1} style={styles.brand} {...dragRegion}>
          Pocket
        </Text>
        <View style={{ flex: 1, alignSelf: 'stretch' }} {...dragRegion} />
        <IconButton
          label={`Search (${modKey}K)`}
          onPress={search}>
          <Search size={15} color={colors.textDim} strokeWidth={2} />
        </IconButton>
        <IconButton label={`Import audio (${modKey}O)`} onPress={() => void importFiles()}>
          <Plus size={17} color={colors.textDim} strokeWidth={2} />
        </IconButton>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 12 }}>
        <LibraryButton count={songs.length} onPress={nav('/')} />
        {isDesktop ? <NavRow path="/files" icon={ic(Folder)} label="Files" hint={HINTS.files} onPress={nav('/files')} /> : anyFolders ? <NavRow path="/collections/folders" icon={ic(Folder)} label="Folders" hint={HINTS.folders} onPress={nav('/collections/folders')} /> : null}
        <NavRow path="/todo" icon={ic(ListTodo)} label="To-do" hint={HINTS.todo} count={todoCount} onPress={nav('/todo')} />
        {/* From the first one on. */}
        {anyComments ? <NavRow path="/comments" icon={ic(MessageSquare)} label="Comments" hint={HINTS.comments} count={commentCount} countColor={colors.on} onPress={nav('/comments')} /> : null}
        <NavRow path="/recent" icon={ic(History)} label="Recently played" hint={HINTS.recent} onPress={nav('/recent')} onPlay={playRecent} />
        <NavRow
          path="/editor"
          icon={ic(AudioLines)}
          label="Editor"
          hint={HINTS.editor}
          onPress={nav('/editor')}
        />
        {review ? <NavRow path="/review" icon={ic(Layers)} label="Unsorted" hint={HINTS.review} count={review} countColor="#F2B880" onPress={nav('/review')} /> : null}

        <SectionHead id="status" title="Status" />
        {folded.includes('status') ? null : TRACK_STATUSES.map((s) => (
          <NavRow
            key={s.id}
            path={`/status/${s.id}`}
            icon={<StatusIcon status={s.id} />}
            label={s.label}
            hint={STATUS_HINTS[s.id]}
            count={statusCounts.get(s.id) ?? 0}
            onPress={nav(`/status/${s.id}`)}
            onPlay={() => playStatus(s.id)}
          />
        ))}

        <SectionHead id="tags" title="Tags" add={{ label: 'New tag', onPress: make('tags', createTag) }} />
        {folded.includes('tags') ? null : tags.map((t) => (
          <NavRow
            key={t.id}
            path={`/tag/${t.id}`}
            icon={<Dot color={t.color} />}
            label={t.name}
            count={tagCounts.get(t.id) ?? 0}
            onPress={nav(`/tag/${t.id}`)}
            onPlay={() => playTag(t.id)}
            onMenu={() => openTagActions(t.id)}
          />
        ))}
        {!tags.length && !folded.includes('tags') ? <Hint label="New tag" onPress={createTag} /> : null}

        <SectionHead id="collections" title="Collections" add={{ label: 'New collection', onPress: make('collections', () => void createCollection()) }} />
        {folded.includes('collections') ? null : (
          <>
            <CollectionRow collection={favorites} onPress={nav(`/collections/${favorites.id}`)} />
            {collections.map((c) => (
              <CollectionRow key={c.id} collection={c} onPress={nav(`/collections/${c.id}`)} />
            ))}
            {!collections.length ? <Hint label="New collection" sub="A pack for an artist, or a playlist" onPress={() => void createCollection()} /> : null}
          </>
        )}
      </ScrollView>

      <View style={{ paddingHorizontal: 8 }}>
        <UploadTray />
      </View>
      <SidebarFooter onNavigate={onNavigate} />
    </View>
  );
}

export const Dot = ({ color }: { color: string }) => <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />;

export function useHover() {
  const [hover, setHover] = useState(false);
  return [hover, { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) }] as const;
}

export const clickProps = (onPress: () => void, onMenu?: () => void, onPlay?: () => void) => ({
  // The first click of a double-click already opened the page.
  onClick: (e: MouseEvent) => {
    if (onPlay && e.detail > 1) return void (e.detail === 2 && onPlay());
    onPress();
  },
  onContextMenu: onMenu
    ? (e: MouseEvent) => {
        e.preventDefault();
        onMenu();
      }
    : undefined,
  role: 'button',
});

/** The main destination: bigger, with a filled background, so it reads as "home" rather than a filter. */
function LibraryButton({ count, onPress }: { count: number; onPress: () => void }) {
  const active = useUi((s) => s.path === '/');
  const from = usePlayingFrom('/');
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({ ...clickProps(onPress, undefined, playAllSongs), ...hoverProps, dataSet: { hint: HINTS.library }, 'aria-current': active ? 'page' : undefined })}
      style={[styles.library, active ? { backgroundColor: colors.surfaceHigh, borderColor: '#2E2E33' } : hover ? { backgroundColor: colors.surfaceHigh } : from ? { backgroundColor: playingBg } : null]}>
      <View style={styles.libraryIcon}>
        <Library size={15} color={colors.accentText} strokeWidth={2} />
      </View>
      <Text style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 13.5, color: from ? colors.on : colors.text }}>Library</Text>
      <Playing state={from} />
      <Text style={styles.count}>{count}</Text>
    </View>
  );
}

const rowFill = (active: boolean, hover: boolean, playing: boolean) =>
  active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : playing ? { backgroundColor: playingBg } : null;

function NavRow({
  path,
  icon,
  label,
  hint,
  count,
  countColor,
  onPress,
  onMenu,
  onPlay,
  under,
}: {
  path: string;
  icon: ReactNode;
  label: string;
  hint?: string;
  count?: number;
  countColor?: string;
  onPress: () => void;
  onMenu?: () => void;
  /** Double-click. */
  onPlay?: () => void;
  /** Also lit up on the pages under it. */
  under?: boolean;
}) {
  const active = useUi((s) => s.path === path || (!!under && s.path.startsWith(`${path}/`)));
  const from = usePlayingFrom(path);
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({ ...clickProps(onPress, onMenu, onPlay), ...hoverProps, dataSet: hint ? { hint } : undefined, 'aria-current': active ? 'page' : undefined })}
      style={[styles.navRow, rowFill(active, hover, !!from)]}>
      <View style={styles.navIcon}>{icon}</View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: from ? colors.on : colors.text }}>
        {label}
      </Text>
      <Playing state={from} />
      {count ? <Text style={[styles.count, countColor ? { color: countColor } : null]}>{count}</Text> : null}
    </View>
  );
}

function CollectionRow({ collection: c, onPress }: { collection: Collection; onPress: () => void }) {
  const active = useUi((s) => s.path === `/collections/${c.id}`);
  const from = usePlayingFrom(`/collections/${c.id}`);
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({
        ...clickProps(onPress, () => openCollectionActions(c), () => playCollection(c)),
        ...hoverProps,
      })}
      style={[styles.navRow, { height: 36 }, rowFill(active, hover, !!from)]}>
      <View style={[styles.navIcon, { width: 24 }]}>
        <CollectionCover collection={c} size={24} />
      </View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: from ? colors.on : colors.text }}>
        {c.name}
      </Text>
      <Playing state={from} />
      {c.trackIds.length ? <Text style={styles.count}>{c.trackIds.length}</Text> : null}
    </View>
  );
}

/** Its name folds the group up. The caret stays while it is, or it'd look empty. */
function SectionHead({ id, title, add }: { id: SidebarGroup; title: string; add?: { label: string; onPress: () => void } }) {
  const folded = useTabs((s) => s.folded.includes(id));
  const [hover, hoverProps] = useHover();
  return (
    <View {...dom(hoverProps)} style={styles.sectionHead}>
      <View
        {...dom({
          onClick: () => foldGroup(id),
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            foldGroup(id);
          },
          role: 'button',
          tabIndex: 0,
          'aria-expanded': !folded,
          'aria-label': title,
        })}
        style={styles.sectionName}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <View style={[styles.caret, { opacity: folded || hover || isPhoneBrowser ? 1 : 0, transform: [{ rotate: folded ? '-90deg' : '0deg' }] }] as object[]}>
          <ChevronDown size={12} color={colors.textDim} strokeWidth={2.2} />
        </View>
      </View>
      {add ? (
        <IconButton label={add.label} size={22} onPress={add.onPress}>
          <Plus size={12} color={colors.textDim} strokeWidth={2.2} />
        </IconButton>
      ) : null}
    </View>
  );
}

/** Quiet call to action where a section is empty. */
function Hint({ label, sub, onPress }: { label: string; sub?: string; onPress: () => void }) {
  const [hover, hoverProps] = useHover();
  return (
    <View {...dom({ onClick: onPress, ...hoverProps, role: 'button', title: sub ?? 'Make your first tag' })} style={[styles.navRow, sub ? { height: 44 } : null, hover && { backgroundColor: colors.hover }]}>
      <View style={styles.navIcon}>
        <Plus size={13} color={colors.textDim} strokeWidth={2} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 13, color: colors.text }}>
          {label}
        </Text>
        {sub ? (
          <Text numberOfLines={1} style={{ fontSize: 11, color: colors.textDim, marginTop: 1 }}>
            {sub}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function SidebarFooter({ onNavigate }: { onNavigate?: () => void }) {
  const user = useAuth((s) => s.user);
  const roots = useWatcher((s) => s.roots);
  const active = roots.some((r) => r.active) && !roots.some((r) => r.error);
  const watched = !roots.length ? null : roots.length === 1 ? nameOf(roots[0]!.path) : `${roots.length} folders`;
  const inSettings = useUi((s) => !!s.settings);
  const go = (fn: () => void) => () => {
    fn();
    onNavigate?.();
  };
  return (
    <View style={styles.footer}>
      {isDesktop ? (
        <FooterRow
          icon={<FolderSync size={14} color={active ? '#9FD8A4' : colors.textFaint} strokeWidth={1.8} />}
          label={watched ? `Watching ${watched}` : 'Watch export folder…'}
          hint={watched ? HINTS.watching : HINTS.watch}
          dim={!watched}
          onPress={go(() => (watched ? useUi.setState({ settings: 'export' }) : void chooseWatchFolder()))}
        />
      ) : null}
      <FooterRow
        icon={<Avatar name={user?.displayName ?? ''} size={20} />}
        label={user?.displayName ?? ''}
        hint={`Settings (${modKey},)`}
        right={<Settings size={13} color={colors.textFaint} strokeWidth={1.8} />}
        active={inSettings}
        onPress={go(() => useUi.setState({ settings: 'general' }))}
      />
    </View>
  );
}

function FooterRow({ icon, label, hint, right, dim, active, onPress }: { icon: ReactNode; label: string; hint: string; right?: ReactNode; dim?: boolean; active?: boolean; onPress: () => void }) {
  const [hover, hoverProps] = useHover();
  return (
    <View {...dom({ onClick: onPress, ...hoverProps, role: 'button', dataSet: { hint } })} style={[styles.footerRow, active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : null]}>
      <View style={{ width: 20, alignItems: 'center' }}>{icon}</View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 12.5, color: dim ? colors.textDim : colors.text }}>
        {label}
      </Text>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: { backgroundColor: colors.panel, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 },
  brand: { fontFamily: fonts.medium, fontSize: 11.5, letterSpacing: 0, color: colors.text, paddingLeft: 7, flexShrink: 1, cursor: 'default' as 'auto' },
  library: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 42,
    paddingHorizontal: 8,
    borderRadius: 9,
    marginTop: 6,
    marginBottom: 6,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    cursor: 'default' as 'auto',
  },
  libraryIcon: { width: 26, height: 26, borderRadius: 7, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  // A little air between rows so neighbouring hover highlights don't merge into one block.
  navRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 30, marginBottom: 2, paddingHorizontal: 8, borderRadius: 7, cursor: 'default' as 'auto' },
  navIcon: { width: 20, alignItems: 'center', justifyContent: 'center' },
  count: { fontSize: 11.5, color: colors.textFaint, fontVariant: ['tabular-nums'] },
  sectionHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 2, height: 28, marginTop: 14 },
  sectionName: { flex: 1, height: '100%', flexDirection: 'row', alignItems: 'center', gap: 5, cursor: 'default' as 'auto' },
  caret: { transitionProperty: 'transform', transitionDuration: '120ms' } as object,
  sectionTitle: { fontFamily: fonts.regular, fontSize: 12.5, color: colors.text },
  footer: { padding: 8, gap: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 32, paddingHorizontal: 8, borderRadius: 7, cursor: 'default' as 'auto' },
});
