import { STATUS_COLORS, TRACK_STATUSES, type Collection } from '@shared/types';
import { router } from 'expo-router';
import { FolderSync, History, Layers, Library, ListTodo, PanelLeft, Plus, Scissors, Search, Settings } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { openTagActions } from '@/components/actions';
import { CollectionCover, createCollection, openCollectionActions, playCollection } from '@/components/collections';
import { Avatar } from '@/components/Cover';
import { addSongs } from '@/components/localSongs';
import { IconButton, Text } from '@/components/primitives';
import { createTag } from '@/components/TagManager';
import { BetaTag } from '@/components/tools/BetaTag';
import { UploadTray } from '@/components/UploadTray';
import { chooseWatchFolder, isDesktop, isMacDesktop, modKey, useWatcher } from '@/lib/desktop';
import { pickAudio } from '@/lib/pick';
import { useAuth } from '@/stores/auth';
import { useLibrary, useStemSuggestions } from '@/stores/library';
import { openTodoCount, useTodos } from '@/stores/todos';
import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom, dragRegion } from './dom';
import { TAB_BAR_HEIGHT } from './TabBar';
import { activateTab, openInNewTab, toggleSidebar, useTabs } from './tabs';
import { focusListSearch } from './TrackTable';

export async function importFiles() {
  addSongs(await pickAudio(true));
}

/** ⌘F: search the list on screen, or the whole library from a track page. */
export function searchLibrary() {
  const path = useUi.getState().path;
  const onList = path === '/' || /^\/(status|tag|collections\/[^/]+$)/.test(path) || path === '/recent';
  focusListSearch(); // a list that isn't on screen yet picks this up when it appears
  if (!onList) router.push('/');
}

/**
 * Desktop navigation. Library sits on top as the main destination; the views below it (to-do,
 * recently played, statuses, tags) give everyone something useful here even before they make a
 * collection, and collections follow.
 */
export function Sidebar({ style, onNavigate, hideToggle }: { style?: object; onNavigate?: () => void; hideToggle?: boolean }) {
  const songs = useLibrary((s) => s.tracks);
  const tags = useLibrary((s) => s.tags);
  const collections = useLibrary((s) => s.collections);
  const todoCount = useTodos((s) => openTodoCount(s.items));
  const review = useStemSuggestions().length;

  useEffect(() => {
    void useTodos.getState().refresh();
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

  const nav = (path: string) => (newTab?: boolean) => {
    if (newTab) openInNewTab(path);
    else router.push(path as '/');
    onNavigate?.();
  };
  const ic = (Icon: typeof Library) => <Icon size={15} color={colors.textDim} strokeWidth={1.8} />;

  return (
    <View style={[styles.sidebar, style]}>
      <View style={[styles.header, { height: TAB_BAR_HEIGHT, paddingTop: isDesktop && !isMacDesktop ? 4 : 0 }]} {...dragRegion}>
        {/* Mac: traffic lights, the name, then the sidebar button, all on one line (tauri.conf.json places the lights). */}
        {isMacDesktop ? <View style={{ width: 66 }} {...dragRegion} /> : null}
        <Text numberOfLines={1} style={styles.brand} {...dragRegion}>
          Pocket
        </Text>
        {hideToggle ? null : (
          <IconButton label={`Hide sidebar (${modKey}\\)`} onPress={toggleSidebar}>
            <PanelLeft size={15} color={colors.textDim} strokeWidth={1.8} />
          </IconButton>
        )}
        <View style={{ flex: 1, alignSelf: 'stretch' }} {...dragRegion} />
        <IconButton
          label={`Search (${modKey}F)`}
          onPress={() => {
            searchLibrary();
            onNavigate?.();
          }}>
          <Search size={15} color={colors.textDim} strokeWidth={2} />
        </IconButton>
        <IconButton label={`Import audio (${modKey}O)`} onPress={() => void importFiles()}>
          <Plus size={17} color={colors.textDim} strokeWidth={2} />
        </IconButton>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 12 }}>
        {/* Library never replaces the page you're on: it opens in its own tab, or switches to the one that has it. */}
        <LibraryButton
          count={songs.length}
          onPress={() => {
            openInNewTab('/');
            onNavigate?.();
          }}
        />
        <NavRow path="/todo" icon={ic(ListTodo)} label="To-do" count={todoCount} onPress={nav('/todo')} />
        <NavRow path="/recent" icon={ic(History)} label="Recently played" onPress={nav('/recent')} />
        {review ? <NavRow path="/review" icon={ic(Layers)} label="Unsorted" count={review} countColor="#F2B880" onPress={nav('/review')} /> : null}

        <SectionHead title="Status" />
        {TRACK_STATUSES.map((s) => (
          <NavRow
            key={s.id}
            path={`/status/${s.id}`}
            icon={<Dot color={STATUS_COLORS[s.id]} />}
            label={s.label}
            count={statusCounts.get(s.id) ?? 0}
            onPress={nav(`/status/${s.id}`)}
          />
        ))}

        <SectionHead title="Tags" add={{ label: 'New tag', onPress: createTag }} />
        {tags.map((t) => (
          <NavRow
            key={t.id}
            path={`/tag/${t.id}`}
            icon={<Dot color={t.color} />}
            label={t.name}
            count={tagCounts.get(t.id) ?? 0}
            onPress={nav(`/tag/${t.id}`)}
            onMenu={() => openTagActions(t.id)}
          />
        ))}
        {!tags.length ? <Hint label="New tag" onPress={createTag} /> : null}

        <SectionHead title="Collections" add={{ label: 'New collection', onPress: () => void createCollection() }} />
        {sortedCollections.map((c) => (
          <CollectionRow key={c.id} collection={c} onPress={nav(`/collections/${c.id}`)} />
        ))}
        {!collections.length ? <Hint label="New collection" sub="A pack for an artist, or a playlist" onPress={() => void createCollection()} /> : null}

        <SectionHead title="Extras" />
        <NavRow path="/editor" icon={ic(Scissors)} label="Editor" tag={<BetaTag />} onPress={() => {
            // There's one project, so one tab with it is enough.
            const open = useTabs.getState().tabs.find((t) => t.path === '/editor');
            if (!open) return nav('/editor')();
            activateTab(open.id);
            onNavigate?.();
          }} />
      </ScrollView>

      <View style={{ paddingHorizontal: 8 }}>
        <UploadTray />
      </View>
      <SidebarFooter onNavigate={onNavigate} />
    </View>
  );
}

const Dot = ({ color }: { color: string }) => <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />;

function useHover() {
  const [hover, setHover] = useState(false);
  return [hover, { onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) }] as const;
}

const clickProps = (onPress: (newTab?: boolean) => void, onMenu?: () => void) => ({
  onClick: (e: MouseEvent) => onPress(e.metaKey || e.ctrlKey),
  onAuxClick: (e: MouseEvent) => e.button === 1 && onPress(true),
  onContextMenu: onMenu
    ? (e: MouseEvent) => {
        e.preventDefault();
        onMenu();
      }
    : undefined,
  role: 'button',
});

/** The main destination: bigger, with a filled background, so it reads as "home" rather than a filter. */
function LibraryButton({ count, onPress }: { count: number; onPress: (newTab?: boolean) => void }) {
  const active = useUi((s) => s.path === '/');
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({ ...clickProps(onPress), ...hoverProps, 'aria-current': active ? 'page' : undefined })}
      style={[styles.library, active ? { backgroundColor: colors.surfaceHigh, borderColor: '#2E2E33' } : hover ? { backgroundColor: colors.surfaceHigh } : null]}>
      <View style={styles.libraryIcon}>
        <Library size={15} color={colors.accentText} strokeWidth={2} />
      </View>
      <Text style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 13.5, color: colors.text }}>Library</Text>
      <Text style={styles.count}>{count}</Text>
    </View>
  );
}

function NavRow({
  path,
  icon,
  label,
  count,
  countColor,
  onPress,
  onMenu,
  tag,
  under,
}: {
  path: string;
  icon: ReactNode;
  label: string;
  count?: number;
  countColor?: string;
  onPress: (newTab?: boolean) => void;
  onMenu?: () => void;
  tag?: ReactNode;
  /** Also lit up on the pages under it. */
  under?: boolean;
}) {
  const active = useUi((s) => s.path === path || (!!under && s.path.startsWith(`${path}/`)));
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({ ...clickProps(onPress, onMenu), ...hoverProps, 'aria-current': active ? 'page' : undefined })}
      style={[styles.navRow, active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : null]}>
      <View style={styles.navIcon}>{icon}</View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: colors.text }}>
        {label}
      </Text>
      {tag}
      {count ? <Text style={[styles.count, countColor ? { color: countColor } : null]}>{count}</Text> : null}
    </View>
  );
}

function CollectionRow({ collection: c, onPress }: { collection: Collection; onPress: (newTab?: boolean) => void }) {
  const active = useUi((s) => s.path === `/collections/${c.id}`);
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({
        ...clickProps(onPress, () => openCollectionActions(c)),
        // Double-click plays it, like a playlist (the first click already opened it).
        onClick: (e: MouseEvent) => (e.detail === 2 ? playCollection(c) : e.detail === 1 && onPress(e.metaKey || e.ctrlKey)),
        ...hoverProps,
      })}
      style={[styles.navRow, { height: 36 }, active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : null]}>
      <View style={[styles.navIcon, { width: 24 }]}>
        <CollectionCover collection={c} size={24} />
      </View>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: colors.text }}>
        {c.name}
      </Text>
      {c.trackIds.length ? <Text style={styles.count}>{c.trackIds.length}</Text> : null}
    </View>
  );
}

function SectionHead({ title, add }: { title: string; add?: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.sectionHead}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={{ flex: 1 }} />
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
    <View {...dom({ onClick: onPress, ...hoverProps, role: 'button' })} style={[styles.navRow, sub ? { height: 44 } : null, hover && { backgroundColor: colors.hover }]}>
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
  const watcher = useWatcher();
  const inSettings = useUi((s) => !!s.settings);
  const folderName = watcher.folder?.split(/[\\/]/).filter(Boolean).pop();
  const go = (fn: () => void) => () => {
    fn();
    onNavigate?.();
  };
  return (
    <View style={styles.footer}>
      {isDesktop ? (
        <FooterRow
          icon={<FolderSync size={14} color={watcher.active ? '#9FD8A4' : colors.textFaint} strokeWidth={1.8} />}
          label={folderName ? `Watching ${folderName}` : 'Watch export folder…'}
          dim={!folderName}
          onPress={go(() => (folderName ? useUi.setState({ settings: 'export' }) : void chooseWatchFolder()))}
        />
      ) : null}
      <FooterRow
        icon={<Avatar name={user?.displayName ?? ''} size={20} />}
        label={user?.displayName ?? ''}
        right={<Settings size={13} color={colors.textFaint} strokeWidth={1.8} />}
        active={inSettings}
        onPress={go(() => useUi.setState({ settings: 'general' }))}
      />
    </View>
  );
}

function FooterRow({ icon, label, right, dim, active, onPress }: { icon: ReactNode; label: string; right?: ReactNode; dim?: boolean; active?: boolean; onPress: () => void }) {
  const [hover, hoverProps] = useHover();
  return (
    <View {...dom({ onClick: onPress, ...hoverProps, role: 'button' })} style={[styles.footerRow, active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.hover } : null]}>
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
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 2 },
  brand: { fontFamily: fonts.medium, fontSize: 11.5, letterSpacing: 0, color: colors.text, paddingLeft: 6, paddingRight: 4, flexShrink: 1, cursor: 'default' as 'auto' },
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
  sectionTitle: { fontFamily: fonts.regular, fontSize: 12.5, color: colors.text },
  footer: { padding: 8, gap: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 32, paddingHorizontal: 8, borderRadius: 7, cursor: 'default' as 'auto' },
});
