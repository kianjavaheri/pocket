import { router, Slot, usePathname } from 'expo-router';
import { ChevronLeft, PanelLeft } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { dragRegion, installFocusStyle, installScrollbarStyle } from '@/components/desktop/dom';
import { FAVORITES } from '@/components/favorites';
import { PageFade } from '@/components/CoverFade';
import { Palette } from '@/components/desktop/Palette';
import { closePalette, openPalette, usePalette } from '@/components/desktop/paletteStore';
import { PhoneBar } from '@/components/desktop/PhoneBar';
import { Listening } from '@/components/desktop/Listening';
import { useKeptScroll, usePlace } from '@/components/desktop/place';
import { PLAYER_BAR_HEIGHT, PlayerBar } from '@/components/desktop/PlayerBar';
import { QueuePanel } from '@/components/desktop/QueuePanel';
import { QueueSide } from '@/components/desktop/QueueSide';
import { goTo, goToLibrary, importFiles, searchLibrary, Sidebar } from '@/components/desktop/Sidebar';
import { SettingsWindow } from '@/components/desktop/SettingsWindow';
import { RAIL_W, SidebarRail } from '@/components/desktop/SidebarRail';
import { SidebarResizer } from '@/components/desktop/SidebarResizer';
import { groupShortcut, SidebarButton, TabBar } from '@/components/desktop/TabBar';
import { PinnedHint } from '@/components/desktop/PinnedHint';
import { TabsHandle } from '@/components/desktop/TabsHandle';
import { installTooltips } from '@/components/desktop/tooltips';
import { startProjectSync } from '@/components/editor/projectSync';
import { useEditor } from '@/components/editor/store';
import { FileQuestions } from '@/components/files/Questions';
import { toggleQueue } from '@/components/queue';
import { closeOneTab } from '@/components/desktop/lastInGroup';
import { canGoBack, closeActive, closeListening, cycleTab, jumpToTab, newEmptyTab, openListening, pruneTabs, QUEUE_DEFAULT, QUEUE_MIN, restoreTabs, SIDEBAR_MIN, syncTabsToPath, tabBack, tabForward, toggleSidebar, toggleTabBar, useTabs } from '@/components/desktop/tabs';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { TrackSheetProvider, useTrackSheet } from '@/components/TrackSheet';
import { ViewSwitch } from '@/components/ViewSwitch';
import { restoreAppIcon } from '@/lib/appIcon';
import { installZoomShortcuts, isDesktop, isMacDesktop } from '@/lib/desktop';
import { installPhoneStyle, isPhoneBrowser, isTouchBrowser } from '@/lib/device';
import { pageKeys } from '@/lib/pageKeys';
import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors } from '@/theme';

installFocusStyle();
installScrollbarStyle();
installPhoneStyle();

/** Below this width the sidebar and workspace swap places instead of sitting side by side. */
const SPLIT_MIN = 760;

/** What the page keeps beside a sidebar and the queue. */
const PAGE_MIN = 460;

/** In a phone's browser the player's bar pulls up a sheet, as in the app. */
export default function AppShell() {
  useEffect(startProjectSync, []);
  if (!isPhoneBrowser) return <DesktopShell />;
  return (
    <TrackSheetProvider>
      <DesktopShell />
    </TrackSheetProvider>
  );
}

/**
 * Desktop/web shell: navigation sidebar (library, views, collections), tabbed workspace (each tab
 * a list or a track), transport across the bottom.
 */
function DesktopShell() {
  const { width } = useWindowDimensions();
  const path = usePathname();
  const sidebarOpen = useTabs((s) => s.sidebarOpen);
  // A wide sidebar gives way in a small window, so the page keeps enough room.
  const sidebarWidth = Math.min(useTabs((s) => s.sidebarWidth), Math.max(SIDEBAR_MIN, width - 520));
  /** The edge that's being dragged, and whether all of the sidebar was there: it doesn't come or go meanwhile. */
  const [resizing, setResizing] = useState<{ queue: boolean; side: boolean } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const back = useTabs(canGoBack);
  // (A phone on its side is wide enough, but not tall enough.)
  const split = width >= SPLIT_MIN && !isPhoneBrowser;
  const sheet = useTrackSheet();
  const atHome = path === '/';
  const trackId = path.startsWith('/track/') ? path.slice(7) : null;
  const ready = useTabSync(path);

  // Widened with the drawer open: it's the regular sidebar now.
  if (split && drawer) setDrawer(false);

  const queueOpen = useTabs((s) => s.queueOpen) && !isPhoneBrowser;
  // Not enough room for both sides and the page: the sidebar is a rail until the queue is closed.
  const queueWidth = Math.min(useTabs((s) => s.queueWidth), Math.max(QUEUE_MIN, width - RAIL_W - PAGE_MIN));
  const sideOpen = resizing ? resizing.side : sidebarOpen && !(queueOpen && width - sidebarWidth - queueWidth < PAGE_MIN);
  const dragEdge = (queue: boolean) => (on: boolean) => setResizing(on ? { queue, side: sideOpen } : null);
  useShortcuts(() => (split ? toggleSidebar(sideOpen) : setDrawer((d) => !d)));
  useKeptScroll(usePlace(path));
  // On a phone an open project has the whole screen, with its own way back.
  const project = useEditor((s) => s.edit.sources.length > 0);
  // While you work in the editor its own play button is the one that counts. (Something started from elsewhere
  // still needs its bar.)
  const working = useEditor((s) => (isTouchBrowser ? s.edit.sources.length > 0 : s.working));
  const playing = usePlayer((s) => s.playing);
  const listening = useTabs((s) => s.listening) && !isPhoneBrowser;
  // Going to another page or tab leaves the listening screen.
  const where = `${useTabs((s) => s.active)} ${path}`;
  useEffect(() => useTabs.setState({ listening: false }), [where]);
  const barAway = listening || (path === '/editor' && working && !playing);
  const bar = isPhoneBrowser ? barAway ? null : <PhoneBar /> : (
    <View style={[styles.bar, barAway && { height: 0, overflow: 'hidden' }]} aria-hidden={barAway}>
      <PlayerBar />
    </View>
  );
  const tabsHidden = useTabs((s) => s.tabsHidden);
  const whole = isPhoneBrowser && path === '/editor' && project;

  if (!split) {
    // Narrow window: one page at a time, sidebar slides over it.
    return (
      <View style={styles.root}>
        <View style={styles.body}>
          <View nativeID="main-area" style={styles.main}>
            {trackId ? <PageFade bar={CHROME_H} /> : null}
            {whole ? null : <View style={[styles.narrowChrome, { paddingLeft: isMacDesktop ? 78 : 8 }]} {...dragRegion}>
              <IconButton label="Show sidebar" size={isPhoneBrowser ? 40 : undefined} onPress={() => setDrawer(true)}>
                <PanelLeft size={isPhoneBrowser ? 20 : 15} color={colors.textDim} strokeWidth={1.8} />
              </IconButton>
              {!atHome && back ? (
                <Touchable onPress={tabBack} accessibilityLabel="Back" style={styles.back}>
                  <ChevronLeft size={16} color={colors.textDim} />
                  {sheet && trackId && width < 370 ? null : <Text variant="caption">Back</Text>}
                </Touchable>
              ) : null}
              {sheet && trackId ? (
                <View pointerEvents="box-none" style={styles.switch}>
                  <ViewSwitch view="details" onChange={() => sheet.open(trackId)} />
                </View>
              ) : null}
            </View>}
            <View style={styles.page}>
              <View style={{ flex: 1, minWidth: 0 }}>{ready ? <Slot /> : null}</View>
              {listening ? <Listening /> : null}
            </View>
            {isDesktop ? <FileQuestions /> : null}
          </View>
          {drawer ? (
            <>
              <Touchable onPress={() => setDrawer(false)} style={styles.scrim} accessibilityLabel="Close sidebar" hint="">
                <View />
              </Touchable>
              <Animated.View style={[styles.drawer, drawerIn]}>
                <Sidebar style={{ flex: 1 }} hideToggle onNavigate={() => setDrawer(false)} />
              </Animated.View>
            </>
          ) : null}
          {queueOpen ? (
            <>
              <Touchable onPress={() => useTabs.setState({ queueOpen: false })} style={styles.scrim} accessibilityLabel="Close queue" hint="">
                <View />
              </Touchable>
              <Animated.View style={[styles.drawer, styles.queueDrawer, queueIn]}>
                <QueuePanel />
              </Animated.View>
            </>
          ) : null}
        </View>
        {bar}
        <SettingsWindow />
        <Palette />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.body}>
        <Animated.View
          style={{
            width: sideOpen ? sidebarWidth : RAIL_W,
            overflow: 'hidden',
            // No easing while dragging the edge, or the sidebar lags the pointer.
            transitionProperty: resizing && !resizing.queue ? 'none' : 'width',
            transitionDuration: 200,
            transitionTimingFunction: 'ease-out',
          }}>
          {sideOpen ? <Sidebar style={{ flex: 1, width: sidebarWidth }} /> : <SidebarRail />}
        </Animated.View>
        {sideOpen ? <SidebarResizer width={sidebarWidth} max={width - PAGE_MIN - (queueOpen ? queueWidth : RAIL_W)} onResizing={dragEdge(false)} /> : null}
        <View nativeID="main-area" style={styles.main}>
          <TabBar sidebarOpen={sideOpen} />
          <View style={styles.page}>
            <View style={{ flex: 1, minWidth: 0 }}>{ready ? <Slot /> : null}</View>
            {listening ? <Listening /> : null}
          </View>
          {isDesktop ? <FileQuestions /> : null}
          {tabsHidden && !listening ? <TabsHandle /> : null}
        </View>
        <QueueSide open={queueOpen} width={queueWidth} still={!!resizing} />
        {queueOpen ? <SidebarResizer queue width={queueWidth} max={width - PAGE_MIN - (sideOpen ? sidebarWidth : RAIL_W)} onResizing={dragEdge(true)} /> : null}
      </View>
      <SidebarButton open={sideOpen} />
      {bar}
      <PinnedHint />
      <SettingsWindow />
      <Palette />
    </View>
  );
}

const drawerIn = {
  animationName: { from: { transform: [{ translateX: -24 }], opacity: 0 }, to: { transform: [{ translateX: 0 }], opacity: 1 } },
  animationDuration: '160ms',
  animationTimingFunction: 'ease-out',
} as const;

const queueIn = {
  animationName: { from: { transform: [{ translateX: 40 }], opacity: 0 }, to: { transform: [{ translateX: 0 }], opacity: 1 } },
  animationDuration: '180ms',
  animationTimingFunction: 'ease-out',
} as const;

/** Restore last session's tabs, then keep the active tab in step with the URL. */
function useTabSync(path: string) {
  const [ready, setReady] = useState(false);
  /** Still on the way from "/" to the restored tab's page: "/" isn't somewhere the tab has been. */
  const restoring = useRef(false);
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const collections = useLibrary((s) => s.collections);
  const tags = useLibrary((s) => s.tags);
  const loaded = useLibrary((s) => s.loaded);

  useEffect(() => {
    let alive = true;
    void restoreTabs().then((route) => {
      if (!alive) return;
      if (route && window.location.pathname === '/') {
        restoring.current = true;
        router.replace(route as '/');
      }
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!ready || (restoring.current && path === '/')) return;
    restoring.current = false;
    syncTabsToPath(path);
  }, [path, ready]);

  useEffect(() => {
    if (!loaded) return;
    const lib = { tracks, stems };
    pruneTabs((p) => {
      const [, kind, id] = p.split('/');
      if (kind === 'track') return !!findTrack(lib, id);
      if (kind === 'collections' && id && id !== 'folders' && id !== FAVORITES) return collections.some((c) => c.id === id);
      if (kind === 'tag') return tags.some((t) => t.id === id);
      return true;
    });
  }, [tracks, stems, collections, tags, loaded]);

  return ready;
}

/** ⌘W: close the open dialog, else the tab you're in. A place has none: nothing happens. */
function closeActiveTab() {
  if (usePalette.getState().asked) return closePalette();
  if (useUi.getState().dialog) return useUi.getState().close();
  // Settings cover the tab: close those, not a tab you can't see.
  if (useUi.getState().settings) return useUi.setState({ settings: null });
  closeActive(closeOneTab);
}

/** ⌘E, ⌘R, ⇧⌘T and ⇧⌘F: straight to a page. */
function placeFor(key: string, shift: boolean): string | null {
  if (shift) return key === 't' ? '/todo' : key !== 'f' ? null : isDesktop ? '/files' : '/collections/folders';
  return key === 'e' ? '/editor' : key === 'r' ? '/recent' : null;
}

function useShortcuts(sidebar: () => void) {
  const latest = useRef(sidebar);
  useEffect(() => {
    latest.current = sidebar;
  });
  useEffect(() => installZoomShortcuts(), []);
  useEffect(() => installTooltips(), []);
  useEffect(() => restoreAppIcon(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (useUi.getState().dialog) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const asked = usePalette.getState().asked;
      if (mod && key === 'k' && !e.shiftKey && !e.altKey && !isPhoneBrowser) {
        e.preventDefault();
        if (e.repeat) return;
        if (asked && !asked.tab) closePalette();
        else openPalette();
        return;
      }
      if (asked) {
        // Typing in the search bar: only what puts it away, or asks for something else.
        if ((e.key === 'Escape' && !e.isComposing) || (mod && key === 'w' && !e.shiftKey)) {
          e.preventDefault();
          closePalette();
          return;
        }
        if (!mod || !['f', 't', 'e', 'r', 'o', ','].includes(key)) return;
        closePalette();
      }
      // Settings are up: only what closes them works, not shortcuts for the page behind.
      if (useUi.getState().settings) {
        if ((e.key === 'Escape' && !e.isComposing) || (mod && (key === ',' || (key === 'w' && !e.shiftKey)))) {
          e.preventDefault();
          useUi.setState({ settings: null });
        }
        return;
      }
      // By its place on the keyboard: with Option down a Mac says it's another letter. AltGr is for typing.
      if (mod && e.altKey && !e.shiftKey && (key === 'b' || e.code === 'KeyB') && !e.getModifierState('AltGraph')) {
        e.preventDefault();
        if (!isPhoneBrowser && !e.repeat) toggleQueue();
        return;
      }
      const { listening } = useTabs.getState();
      if (listening && e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        closeListening();
        return;
      }
      // The page's own keys come first (the editor's: its space bar plays the clips, not the song below).
      if (!listening && !typing && !e.isComposing && pageKeys.current?.(e)) {
        e.preventDefault();
        return;
      }
      if (mod && key === 'l' && !e.altKey) {
        e.preventDefault();
        if (isPhoneBrowser || e.repeat) return;
        if (!e.shiftKey) goToLibrary();
        else if (listening) closeListening();
        else openListening();
      } else if (mod && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) && window.innerWidth >= SPLIT_MIN && !isPhoneBrowser) {
        if (jumpToTab(Number(e.key))) e.preventDefault();
      } else if (mod && !e.altKey && placeFor(key, e.shiftKey)) {
        e.preventDefault();
        if (!e.repeat) goTo(placeFor(key, e.shiftKey)!);
      } else if (mod && key === 'f' && !e.shiftKey) {
        e.preventDefault();
        useTabs.setState({ listening: false });
        searchLibrary();
      } else if (mod && key === 'o') {
        e.preventDefault();
        void importFiles();
      } else if (mod && key === 't' && !e.shiftKey) {
        e.preventDefault();
        newEmptyTab();
      } else if (mod && key === 'g' && !e.shiftKey) {
        e.preventDefault();
        groupShortcut();
      } else if (!typing && e.key === 'Escape' && (useTabs.getState().selected.length || useTabs.getState().pickedGroup)) {
        useTabs.setState({ selected: [], pickedGroup: null });
      } else if (mod && key === 'w' && !e.shiftKey) {
        // Windows (the Mac app's menu sends pocket:close-tab instead; a browser keeps ⌘W for itself).
        e.preventDefault();
        if (!e.repeat) closeActiveTab();
      } else if (mod && !e.shiftKey && e.key === '[' && !typing) {
        e.preventDefault();
        tabBack();
      } else if (mod && !e.shiftKey && e.key === ']' && !typing) {
        e.preventDefault();
        tabForward();
      } else if (!typing && (e.key === 'Backspace' || e.key === 'Delete')) {
        // Never let WebView's built-in Backspace handler navigate or dismiss a tab outside text fields.
        e.preventDefault();
      } else if (mod && e.shiftKey && (e.key === ']' || e.key === '}')) {
        e.preventDefault();
        cycleTab(1);
      } else if (mod && e.shiftKey && (e.key === '[' || e.key === '{')) {
        e.preventDefault();
        cycleTab(-1);
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
      } else if (mod && e.shiftKey && key === 'b') {
        e.preventDefault();
        // (A small window has no tab bar.)
        if (window.innerWidth >= SPLIT_MIN) toggleTabBar();
      } else if (mod && !e.shiftKey && (key === 'b' || e.key === '\\')) {
        e.preventDefault();
        latest.current();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        useUi.setState({ settings: 'general' });
      } else if (!typing && e.key === ' ') {
        e.preventDefault();
        usePlayer.getState().toggle();
      } else if (!typing && mod && e.key === 'ArrowRight') {
        usePlayer.getState().next();
      } else if (!typing && mod && e.key === 'ArrowLeft') {
        usePlayer.getState().previous();
      }
    };
    // Mouse "back" / "forward" buttons step within the tab.
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        tabBack();
      } else if (e.button === 4) {
        e.preventDefault();
        tabForward();
      }
    };
    // Capture: text fields keep their key presses to themselves, and ⌘F, ⌘T… have to work while typing too.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('pocket:close-tab', closeActiveTab);
    return () => {
      // Signed out: not open again for whoever signs in next.
      useUi.setState({ settings: null });
      closePalette();
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mouseup', onMouse);
      window.removeEventListener('pocket:close-tab', closeActiveTab);
    };
  }, []);
}

/** The bar at the top of a narrow window. */
const CHROME_H = isPhoneBrowser ? 48 : isDesktop ? 44 : 40;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, height: '100%' as unknown as number },
  body: { flex: 1, flexDirection: 'row', minHeight: 0 },
  main: { flex: 1, minWidth: 0, backgroundColor: colors.bg },
  page: { flex: 1, minHeight: 0, flexDirection: 'row' },
  switch: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  narrowChrome: { height: CHROME_H, flexDirection: 'row', alignItems: 'center', gap: 4 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4, paddingRight: 8 },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' },
  drawer: { position: 'absolute', top: 0, left: 0, bottom: 0, width: 280, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24 },
  queueDrawer: { left: 'auto', right: 0, width: QUEUE_DEFAULT },
  bar: { height: PLAYER_BAR_HEIGHT, transitionProperty: 'height', transitionDuration: '180ms', transitionTimingFunction: 'ease-out' } as object,
});
