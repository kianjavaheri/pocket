import { PanelLeft, Plus, X } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { IconButton, Text } from '@/components/primitives';
import { isDesktop, isMacDesktop, modKey } from '@/lib/desktop';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom, dragRegion } from './dom';
import { activateTab, closeTab, newEmptyTab, toggleSidebar, useTabs, type WorkspaceTab } from './tabs';

export const TAB_BAR_HEIGHT = isDesktop ? 46 : 40;

/** Orca-style tab strip across the top of the workspace. Doubles as the window drag area. */
export function TabBar({ sidebarOpen }: { sidebarOpen: boolean }) {
  const tabs = useTabs((s) => s.tabs);
  const active = useTabs((s) => s.active);
  const onTabRoute = useUi((s) => s.path === '/' || s.path.startsWith('/track/'));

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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={styles.strip}>
        {tabs.map((t) => (
          <Tab key={t.id} tab={t} active={onTabRoute && t.id === active} closable={tabs.length > 1 || !!t.trackId} />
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
  const track = useLibrary((s) => (tab.trackId ? s.tracks.find((t) => t.id === tab.trackId) : undefined));
  const playing = usePlayer((s) => !!tab.trackId && s.playing && s.queue[s.index]?.trackId === tab.trackId);
  const [hover, setHover] = useState(false);
  const title = track?.title ?? 'New tab';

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
      {track ? <Cover title={track.title} url={track.coverUrl} size={16} radius={4} /> : null}
      <Text numberOfLines={1} style={[styles.label, { color: active ? colors.text : colors.textDim }, !track && { fontFamily: fonts.regular }]}>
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
