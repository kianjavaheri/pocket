import { router } from 'expo-router';
import { create } from 'zustand';

import { kv } from '@/lib/storage';

/**
 * Workspace tabs (desktop). Each tab shows one track, or nothing yet. The URL is the source of
 * truth for what's on screen: navigating to /track/:id puts that track in the active tab (or
 * switches to the tab that already has it); these helpers only decide where to navigate.
 */
export interface WorkspaceTab {
  id: string;
  trackId: string | null;
}

interface TabsState {
  tabs: WorkspaceTab[];
  active: string;
  sidebarOpen: boolean;
  sidebarWidth: number;
}

export const SIDEBAR_DEFAULT = 280;
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 480;

const KEY = 'pocket.desktop.tabs';
const newTab = (trackId: string | null = null): WorkspaceTab => ({ id: Math.random().toString(36).slice(2, 10), trackId });
const first = newTab();

export const useTabs = create<TabsState>(() => ({ tabs: [first], active: first.id, sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT }));

let restored = false;
const save = () => {
  if (!restored) return; // don't clobber the saved session before it's been read
  const { tabs, active, sidebarOpen, sidebarWidth } = useTabs.getState();
  void kv.set(KEY, { tabs, active, sidebarOpen, sidebarWidth });
};
useTabs.subscribe(save);

/** Restore tabs from the last session; returns the route to show if the URL is just "/". */
export async function restoreTabs(): Promise<string | null> {
  const saved = await kv.get<TabsState>(KEY);
  restored = true;
  if (!saved?.tabs?.length) return null;
  const active = saved.tabs.some((t) => t.id === saved.active) ? saved.active : saved.tabs[0]!.id;
  useTabs.setState({
    tabs: saved.tabs,
    active,
    sidebarOpen: saved.sidebarOpen ?? true,
    sidebarWidth: clampSidebar(saved.sidebarWidth ?? SIDEBAR_DEFAULT),
  });
  const t = saved.tabs.find((x) => x.id === active);
  return t?.trackId ? `/track/${t.trackId}` : null;
}

const routeFor = (t: WorkspaceTab | undefined) => (t?.trackId ? (`/track/${t.trackId}` as const) : ('/' as const));

/** Called whenever the route changes, so the active tab mirrors what's on screen. */
export function syncTabsToPath(path: string) {
  const { tabs, active } = useTabs.getState();
  const m = path.match(/^\/track\/([^/]+)/);
  if (m) {
    const trackId = m[1]!;
    const existing = tabs.find((t) => t.trackId === trackId);
    if (existing) {
      if (existing.id !== active) useTabs.setState({ active: existing.id });
      return;
    }
    useTabs.setState({ tabs: tabs.map((t) => (t.id === active ? { ...t, trackId } : t)) });
  } else if (path === '/') {
    useTabs.setState({ tabs: tabs.map((t) => (t.id === active ? { ...t, trackId: null } : t)) });
  }
  // Other routes (settings) leave tabs alone.
}

export function activateTab(id: string) {
  const tab = useTabs.getState().tabs.find((t) => t.id === id);
  if (!tab) return;
  useTabs.setState({ active: id });
  router.push(routeFor(tab));
}

export function openTrackInNewTab(trackId: string) {
  const existing = useTabs.getState().tabs.find((t) => t.trackId === trackId);
  if (existing) return activateTab(existing.id);
  const tab = newTab(trackId);
  useTabs.setState((s) => ({ tabs: [...s.tabs, tab], active: tab.id }));
  router.push(routeFor(tab));
}

export function newEmptyTab() {
  const tab = newTab();
  useTabs.setState((s) => ({ tabs: [...s.tabs, tab], active: tab.id }));
  router.push('/');
}

export function closeTab(id: string) {
  const { tabs, active } = useTabs.getState();
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (tabs.length === 1) {
    // Closing the last tab just empties it.
    useTabs.setState({ tabs: [{ ...tabs[0]!, trackId: null }] });
    router.push('/');
    return;
  }
  const rest = tabs.filter((t) => t.id !== id);
  if (id !== active) {
    useTabs.setState({ tabs: rest });
    return;
  }
  const next = rest[Math.min(i, rest.length - 1)]!;
  useTabs.setState({ tabs: rest, active: next.id });
  router.push(routeFor(next));
}

/** Back to whatever the active tab shows (e.g. closing settings). */
export function showActiveTab() {
  const { tabs, active } = useTabs.getState();
  router.push(routeFor(tabs.find((t) => t.id === active)));
}

export function cycleTab(dir: 1 | -1) {
  const { tabs, active } = useTabs.getState();
  const i = tabs.findIndex((t) => t.id === active);
  activateTab(tabs[(i + dir + tabs.length) % tabs.length]!.id);
}

/** Drop tabs whose track was deleted. */
export function pruneTabs(trackIds: Set<string>) {
  const { tabs } = useTabs.getState();
  if (tabs.every((t) => !t.trackId || trackIds.has(t.trackId))) return;
  useTabs.setState({ tabs: tabs.map((t) => (t.trackId && !trackIds.has(t.trackId) ? { ...t, trackId: null } : t)) });
}

const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
export const setSidebarWidth = (w: number) => useTabs.setState({ sidebarWidth: clampSidebar(w) });

export const toggleSidebar = () => useTabs.setState((s) => ({ sidebarOpen: !s.sidebarOpen }));
