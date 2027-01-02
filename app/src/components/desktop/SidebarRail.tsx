// The sidebar folded up: icons, and what they're called when you point at them. Only what's needed all the time: the rest is a
// search (⌘K) or a shortcut away. Groups that are folded up in the sidebar aren't here.
import { TRACK_STATUSES, type Collection, type Tag } from '@shared/types';
import { AudioLines, FolderSync, Library, ListTodo, MessageSquare, Search } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import { openTagActions } from '@/components/actions';
import { CollectionCover, openCollectionActions, playCollection } from '@/components/collections';
import { Avatar } from '@/components/Cover';
import { Text } from '@/components/primitives';
import { StatusIcon } from '@/components/StatusIcon';
import { isDesktop, isMacDesktop, modKey } from '@/lib/desktop';
import { nameOf } from '@/lib/exportFiles';
import { chooseWatchFolder, useWatcher } from '@/lib/exportWatcher';
import { useAuth } from '@/stores/auth';
import { useUploads } from '@/stores/uploads';
import { useUi } from '@/stores/ui';
import { colors, fonts, playingBg } from '@/theme';
import { dom, dragRegion, noSelect } from './dom';
import { HINTS, STATUS_HINTS } from './hints';
import { clickProps, playAllSongs, playStatus, playTag, useDestinations, useHover, usePlayingFrom } from './Sidebar';
import { RAIL_W, TAB_BAR_HEIGHT } from './TabBar';
import { toggleSidebar, useTabs } from './tabs';

export { RAIL_W };

const ICON = 18;

export function SidebarRail() {
  const { tags, collections, favorites, todoCount, commentCount, statusCounts, tagCounts, nav, search } = useDestinations();
  const user = useAuth((s) => s.user);
  const roots = useWatcher((s) => s.roots);
  const active = roots.some((r) => r.active) && !roots.some((r) => r.error);
  const watched = !roots.length ? null : roots.length === 1 ? nameOf(roots[0]!.path) : `${roots.length} folders`;
  const uploads = useUploads((s) => s.items.filter((i) => i.status !== 'done').length);
  const failed = useUploads((s) => s.items.some((i) => i.status === 'error'));
  const settings = useUi((s) => s.settings);
  const path = useUi((s) => s.path);
  const folded = useTabs((s) => s.folded);
  /** The page reaches up to the top of the window. (Not a line through a Mac's window buttons.) */
  const alone = useTabs((s) => s.listening || s.tabsHidden) && !isMacDesktop;
  const ic = (Icon: typeof Library, color: string = colors.textDim) => <Icon size={ICON} color={color} strokeWidth={1.7} />;
  const n = (label: string, count: number | undefined, about?: string) => `${label}${count ? ` · ${count}` : ''}${about ? ` — ${about[0]!.toLowerCase()}${about.slice(1)}` : ''}`;
  const open = () => toggleSidebar(false);

  return (
    <View style={[styles.rail, noSelect]} role="navigation">
      {/* One with the tab bar: the window's own buttons and the sidebar's reach over both. */}
      <View style={[styles.corner, alone && styles.edge]} {...dragRegion} />
      <View style={styles.side}>
        <View style={styles.top}>
          <Item label={`Search (${modKey}K)`} onPress={search}>
            {ic(Search)}
          </Item>
        </View>
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={styles.list}>
          <Item path="/" label={n('Library', undefined, HINTS.library)} onPress={nav('/')} onPlay={playAllSongs}>
            <View style={styles.library}>
              <Library size={16} color={colors.accentText} strokeWidth={2} />
            </View>
          </Item>
          <Item path="/todo" label={n('To-do', todoCount, HINTS.todo)} onPress={nav('/todo')}>
            {ic(ListTodo)}
          </Item>
          {/* Only while there's something new in it (and while it's being read). */}
          {commentCount || path === '/comments' ? (
            <Item path="/comments" label={n('Comments', commentCount || undefined, HINTS.comments)} onPress={nav('/comments')}>
              {ic(MessageSquare, commentCount ? colors.on : undefined)}
            </Item>
          ) : null}
          <Item path="/editor" label={n('Editor', undefined, HINTS.editor)} onPress={nav('/editor')}>
            {ic(AudioLines)}
          </Item>

          {folded.includes('status') ? null : (
            <>
              <View style={styles.line} />
              {TRACK_STATUSES.map((s) => (
                <Item key={s.id} low path={`/status/${s.id}`} label={n(s.label, statusCounts.get(s.id), STATUS_HINTS[s.id])} onPress={nav(`/status/${s.id}`)} onPlay={() => playStatus(s.id)}>
                  <StatusIcon status={s.id} size={16} strokeWidth={1.9} />
                </Item>
              ))}
            </>
          )}

          {!tags.length || folded.includes('tags') ? null : (
            <>
              <View style={styles.line} />
              {tags.map((t) => (
                <Item key={t.id} low path={`/tag/${t.id}`} label={n(t.name, tagCounts.get(t.id))} onPress={nav(`/tag/${t.id}`)} onPlay={() => playTag(t.id)} onMenu={() => openTagActions(t.id)}>
                  <TagLetter tag={t} />
                </Item>
              ))}
            </>
          )}

          {folded.includes('collections') ? null : (
            <>
              <View style={styles.line} />
              <CollectionItem collection={favorites} label={n(favorites.name, favorites.trackIds.length)} onPress={nav(`/collections/${favorites.id}`)} />
              {collections.map((c) => (
                <CollectionItem key={c.id} collection={c} label={n(c.name, c.trackIds.length)} onPress={nav(`/collections/${c.id}`)} />
              ))}
            </>
          )}
        </ScrollView>
        <View style={styles.foot}>
          {uploads ? (
            <Item label={failed ? 'Some uploads failed. Open the sidebar to see them' : `Uploading ${uploads} ${uploads === 1 ? 'song' : 'songs'}`} onPress={open}>
              {failed ? <Text style={styles.failed}>!</Text> : <ActivityIndicator size="small" color={colors.textDim} style={{ transform: [{ scale: 0.8 }] }} />}
            </Item>
          ) : null}
          {isDesktop ? (
            <Item
              label={watched ? n(`Watching ${watched}`, undefined, HINTS.watching) : HINTS.watch}
              onPress={() => (watched ? useUi.setState({ settings: 'export' }) : void chooseWatchFolder())}>
              {ic(FolderSync, active ? '#9FD8A4' : colors.textFaint)}
            </Item>
          ) : null}
          <Item label={`Settings (${modKey},)`} lit={!!settings} onPress={() => useUi.setState({ settings: 'general' })}>
            <Avatar name={user?.displayName ?? ''} size={24} bg={colors.surfaceHigh} />
          </Item>
        </View>
      </View>
    </View>
  );
}

/** Its first letter in its color: a dot would look like a status. */
const TagLetter = ({ tag }: { tag: Tag }) => (
  <View style={[styles.tag, { backgroundColor: `${tag.color}26` }]}>
    <Text style={[styles.tagText, { color: tag.color }]}>{([...tag.name.trim()][0] ?? '#').toUpperCase()}</Text>
  </View>
);

const CollectionItem = ({ collection: c, label, onPress }: { collection: Collection; label: string; onPress: () => void }) => (
  <Item path={`/collections/${c.id}`} label={label} onPress={onPress} onPlay={() => playCollection(c)} onMenu={() => openCollectionActions(c)}>
    <CollectionCover collection={c} size={28} />
  </Item>
);

function Item({ path, label, low, lit, onPress, onPlay, onMenu, children }: { path?: string; label: string; /** Less high. */ low?: boolean; lit?: boolean; onPress: () => void; onPlay?: () => void; onMenu?: () => void; children: ReactNode }) {
  const active = useUi((s) => !!path && s.path === path) || !!lit;
  const from = usePlayingFrom(path ?? 'nowhere');
  const [hover, hoverProps] = useHover();
  return (
    <View
      {...dom({ ...clickProps(onPress, onMenu, onPlay), ...hoverProps, 'aria-label': label, 'aria-current': active && path ? 'page' : undefined, dataSet: { hint: label, hintSide: 'right' } })}
      style={[styles.item, low && styles.low, active ? { backgroundColor: colors.surfaceHigh } : hover ? { backgroundColor: colors.surface } : from ? { backgroundColor: playingBg } : null]}>
      {children}
      {from === 'playing' ? <View pointerEvents="none" style={styles.playing} /> : null}
    </View>
  );
}

/** Around the library's icon and a cover (28), and a tag's letter (22), there's as much room on every side. */
const ITEM_H = 40;

const styles = StyleSheet.create({
  rail: { flex: 1, width: RAIL_W },
  corner: { height: TAB_BAR_HEIGHT, backgroundColor: colors.panel },
  edge: { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
  side: { flex: 1, minHeight: 0, backgroundColor: colors.panel, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border },
  top: { alignItems: 'center', gap: 2, paddingTop: 4, paddingBottom: 2 },
  list: { alignItems: 'center', gap: 2, paddingBottom: 12 },
  item: { width: ITEM_H, height: ITEM_H, borderRadius: 9, alignItems: 'center', justifyContent: 'center', cursor: 'default' as 'auto' },
  low: { width: 34, height: 34, borderRadius: 8 },
  library: { width: 28, height: 28, borderRadius: 7, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  line: { width: 24, height: StyleSheet.hairlineWidth, backgroundColor: '#34343A', marginVertical: 8 },
  tag: { width: 22, height: 22, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  tagText: { fontFamily: fonts.semibold, fontSize: 11.5 },
  playing: { position: 'absolute', left: 0, width: 3, height: 14, borderRadius: 2, backgroundColor: colors.on },
  failed: { fontFamily: fonts.bold, fontSize: 15, color: colors.danger },
  foot: { alignItems: 'center', gap: 2, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
