import { STATUS_COLORS, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { ChevronLeft, History, Layers, Library, ListTodo, PanelLeft, Plus, X } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { CollectionCover } from '@/components/collections';
import { Cover } from '@/components/Cover';
import { IconButton, Text } from '@/components/primitives';
import { isDesktop, isMacDesktop, modKey } from '@/lib/desktop';
import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom, dragRegion } from './dom';
import { activateTab, closeTab, isTabPath, newEmptyTab, tabBack, toggleSidebar, trackIdOf, useTabs, type WorkspaceTab } from './tabs';

export const TAB_BAR_HEIGHT = isDesktop ? 46 : 40;

/** Orca-style tab strip across the top of the workspace. Doubles as the window drag area. */
export function TabBar({ sidebarOpen }: { sidebarOpen: boolean }) {
  const tabs = useTabs((s) => s.tabs);
  const active = useTabs((s) => s.active);
  const onTabRoute = useUi((s) => isTabPath(s.path));
  const canGoBack = useTabs((s) => onTabRoute && !!s.tabs.find((t) => t.id === s.active)?.back.length);

  return (
    <View style={styles.bar} {...dragRegion}>
      {!sidebarOpen ? (
        <View style={styles.lead} {...dragRegion}>
          {isMacDesktop ? <View style={{ width: 70 }} {...dragRegion} /> : null}
          <IconButton label={`Show sidebar (${modKey}\\)`} onPress={toggleSidebar}>
            <PanelLeft size={15} color={colors.textDim} strokeWidth={1.8} />
          </IconButton>
        </View>
      ) : null}
      <IconButton label="Back" onPress={tabBack} size={26}>
        <ChevronLeft size={16} color={canGoBack ? colors.textDim : colors.textFaint} strokeWidth={2} style={{ opacity: canGoBack ? 1 : 0.5 }} />
      </IconButton>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={styles.strip}>
        {tabs.map((t) => (
          <Tab key={t.id} tab={t} active={onTabRoute && t.id === active} closable={tabs.length > 1 || t.path !== '/'} />
        ))}
      </ScrollView>
      <IconButton label={`New tab (${modKey}T)`} onPress={newEmptyTab} size={26}>
        <Plus size={14} color={colors.textDim} strokeWidth={2} />
      </IconButton>
      <View style={{ flex: 1, alignSelf: 'stretch' }} {...dragRegion} />
    </View>
  );
}

function Tab({ tab, active, closable }: { tab: WorkspaceTab; active: boolean; closable: boolean }) {
  const { icon, title } = useTabLabel(tab.path);
  const trackId = trackIdOf(tab.path);
  const playing = usePlayer((s) => !!trackId && s.playing && s.queue[s.index]?.trackId === trackId);
  const [hover, setHover] = useState(false);

  return (
    <View
      {...dom({
        onClick: () => activateTab(tab.id),
        onAuxClick: (e: MouseEvent) => e.button === 1 && closeTab(tab.id),
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'tab',
        'aria-selected': active,
        title,
      })}
      style={[styles.tab, active ? styles.tabActive : hover ? { backgroundColor: colors.hover } : null]}>
      {icon}
      <Text numberOfLines={1} style={[styles.label, { color: active ? colors.text : colors.textDim }]}>
        {title}
      </Text>
      {playing && !hover ? <View style={styles.dot} /> : null}
      {closable && (hover || active) ? (
        <IconButton label={`Close ${title}`} size={18} onPress={() => closeTab(tab.id)}>
          <X size={11} color={colors.textDim} strokeWidth={2.2} />
        </IconButton>
      ) : (
        <View style={{ width: playing && !hover ? 0 : 18 }} />
      )}
    </View>
  );
}

const tabIc = (Icon: typeof Library) => <Icon size={13} color={colors.textDim} strokeWidth={1.9} />;
const tabDot = (color: string) => <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color, marginHorizontal: 2 }} />;

/** Icon and title for whatever page a tab shows. */
function useTabLabel(path: string): { icon: ReactNode; title: string } {
  const trackId = trackIdOf(path);
  const seg = path.split('/')[2] ?? '';
  const track = useLibrary((s) => findTrack(s, trackId));
  const tag = useLibrary((s) => (path.startsWith('/tag/') ? s.tags.find((t) => t.id === seg) : undefined));
  const collection = useLibrary((s) => (path.startsWith('/collections/') ? s.collections.find((c) => c.id === seg) : undefined));
  if (trackId) return { icon: track ? <Cover title={track.title} url={track.coverUrl} size={16} radius={4} /> : null, title: track?.title ?? 'Track' };
  if (collection) return { icon: <CollectionCover collection={collection} size={16} />, title: collection.name };
  if (tag) return { icon: tabDot(tag.color), title: tag.name };
  if (path.startsWith('/status/')) {
    const s = TRACK_STATUSES.find((x) => x.id === seg);
    return { icon: tabDot(STATUS_COLORS[seg as TrackStatus] ?? colors.textFaint), title: s?.label ?? 'Status' };
  }
  if (path === '/todo') return { icon: tabIc(ListTodo), title: 'To-do' };
  if (path === '/recent') return { icon: tabIc(History), title: 'Recently played' };
  if (path === '/review') return { icon: tabIc(Layers), title: 'Might be stems' };
  if (path === '/collections') return { icon: tabIc(Layers), title: 'Collections' };
  return { icon: tabIc(Library), title: 'Library' };
}

const styles = StyleSheet.create({
  // Hairline separating the tab strip from the workspace below (same as the sidebar divider).
  bar: { height: TAB_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 4, paddingTop: isDesktop ? 4 : 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  lead: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 4 },
  strip: { gap: 3, alignItems: 'center' },
  tab: {
    height: 30,
    minWidth: 96,
    maxWidth: 220,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 10,
    paddingRight: 5,
    borderRadius: 8,
    cursor: 'default' as 'auto',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  tabActive: { backgroundColor: colors.surface, borderColor: '#2A2A2F' },
  label: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 12.5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#9FD8A4', marginHorizontal: 6 },
});
