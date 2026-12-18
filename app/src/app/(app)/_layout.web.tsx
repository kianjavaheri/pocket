import { router, Slot, usePathname } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { dragRegion } from '@/components/desktop/dom';
import { PlayerBar } from '@/components/desktop/PlayerBar';
import { importFiles, Sidebar, useSidebar } from '@/components/desktop/Sidebar';
import { SidebarResizer } from '@/components/desktop/SidebarResizer';
import { TabBar } from '@/components/desktop/TabBar';
import { cycleTab, newEmptyTab, pruneTabs, restoreTabs, showActiveTab, syncTabsToPath, toggleSidebar, useTabs } from '@/components/desktop/tabs';
import { Text, Touchable } from '@/components/primitives';
import { restoreAppIcon } from '@/lib/appIcon';
import { installZoomShortcuts, isDesktop, isMacDesktop } from '@/lib/desktop';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors } from '@/theme';

/** Below this width the sidebar and workspace swap places instead of sitting side by side. */
const SPLIT_MIN = 760;

/**
 * Desktop/web shell: track list in a collapsible sidebar, tabbed workspace (one track per tab),
 * transport across the bottom.
 */
export default function DesktopShell() {
  const { width } = useWindowDimensions();
  const path = usePathname();
  const sidebarOpen = useTabs((s) => s.sidebarOpen);
  const sidebarWidth = useTabs((s) => s.sidebarWidth);
  const [resizing, setResizing] = useState(false);
  const split = width >= SPLIT_MIN;
  const atHome = path === '/';
  const ready = useTabSync(path);

  useShortcuts();

  if (!split) {
    // Narrow window: list or detail, like a phone.
    return (
      <View style={styles.root}>
        <View style={styles.body}>
          {atHome ? (
            <Sidebar style={{ width: '100%', borderRightWidth: 0 }} />
          ) : (
            <View style={styles.main}>
              <View style={[styles.narrowChrome, { paddingLeft: isMacDesktop ? 78 : 8 }]} {...dragRegion}>
                <Touchable onPress={() => router.replace('/')} style={styles.back}>
                  <ChevronLeft size={16} color={colors.textDim} />
                  <Text variant="caption">Library</Text>
                </Touchable>
              </View>
              <View style={{ flex: 1 }}>
                <Slot />
              </View>
            </View>
          )}
        </View>
        <PlayerBar compact={width < 640} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.body}>
        <Animated.View
          style={{
            width: sidebarOpen ? sidebarWidth : 0,
            overflow: 'hidden',
            // No easing while dragging the edge, or the sidebar lags the pointer.
            transitionProperty: resizing ? 'none' : 'width',
            transitionDuration: 200,
            transitionTimingFunction: 'ease-out',
          }}>
          <Sidebar style={{ flex: 1, width: sidebarWidth }} />
        </Animated.View>
        {sidebarOpen ? <SidebarResizer onResizing={setResizing} /> : null}
        <View style={styles.main}>
          <TabBar sidebarOpen={sidebarOpen} />
          <View style={{ flex: 1 }}>{ready ? <Slot /> : null}</View>
        </View>
      </View>
      <PlayerBar />
    </View>
  );
}

/** Restore last session's tabs, then keep the active tab in step with the URL. */
function useTabSync(path: string) {
  const [ready, setReady] = useState(false);
  const tracks = useLibrary((s) => s.tracks);
  const loaded = useLibrary((s) => s.loaded);

  useEffect(() => {
    let alive = true;
    void restoreTabs().then((route) => {
      if (!alive) return;
      if (route && window.location.pathname === '/') router.replace(route as '/');
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (ready) syncTabsToPath(path);
  }, [path, ready]);

  useEffect(() => {
    if (loaded) pruneTabs(new Set(tracks.map((t) => t.id)));
  }, [tracks, loaded]);

  return ready;
}

function useShortcuts() {
  useEffect(() => installZoomShortcuts(), []);
  useEffect(() => restoreAppIcon(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (useUi.getState().dialog) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'f') {
        e.preventDefault();
        if (!useTabs.getState().sidebarOpen) toggleSidebar();
        useSidebar.setState({ searching: true });
      } else if (mod && key === 'o') {
        e.preventDefault();
        void importFiles();
      } else if (mod && key === 't') {
        e.preventDefault();
        newEmptyTab();
      } else if (mod && e.shiftKey && (e.key === ']' || e.key === '}')) {
        e.preventDefault();
        cycleTab(1);
      } else if (mod && e.shiftKey && (e.key === '[' || e.key === '{')) {
        e.preventDefault();
        cycleTab(-1);
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        router.push('/profile');
      } else if (e.key === 'Escape' && useUi.getState().path === '/profile') {
        showActiveTab();
      } else if (!typing && e.key === ' ') {
        e.preventDefault();
        usePlayer.getState().toggle();
      } else if (!typing && mod && e.key === 'ArrowRight') {
        usePlayer.getState().next();
      } else if (!typing && mod && e.key === 'ArrowLeft') {
        usePlayer.getState().previous();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, height: '100%' as unknown as number },
  body: { flex: 1, flexDirection: 'row', minHeight: 0 },
  main: { flex: 1, minWidth: 0, backgroundColor: colors.bg },
  narrowChrome: { height: isDesktop ? 44 : 40, justifyContent: 'center' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', paddingVertical: 4, paddingRight: 8 },
});
