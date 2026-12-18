import { router } from 'expo-router';
import { create } from 'zustand';

import { kv } from '@/lib/storage';

/**
 * Workspace tabs (desktop). Each tab shows one page: the library, a status/tag/collection list, or a
 * track. The URL is the source of truth for what's on screen; navigating updates the active tab
 * (or switches to the tab that already has that track). Each tab keeps its own back history.
 */
export interface WorkspaceTab {
  id: string;
  path: string;
  /** Earlier paths in this tab, oldest first. */
  back: string[];
}

interface TabsState {
  tabs: WorkspaceTab[];
  active: string;
  sidebarOpen: boolean;
  sidebarWidth: number;
}

export const SIDEBAR_DEFAULT = 260;
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
const HOME = '/';
const BACK_LIMIT = 30;

const KEY = 'pocket.desktop.tabs';
const newTab = (path = HOME): WorkspaceTab => ({ id: Math.random().toString(36).slice(2, 10), path, back: [] });
const first = newTab();

export const useTabs = create<TabsState>(() => ({ tabs: [first], active: first.id, sidebarOpen: true, sidebarWidth: SIDEBAR_DEFAULT }));

/** Pages that live inside a workspace tab (settings doesn't). */
export const isTabPath = (path: string) =>
  path === '/' || /^\/(track|status|tag|collections)(\/|$)/.test(path) || path === '/recent' || path === '/review' || path === '/todo';

export const trackIdOf = (path: string) => path.match(/^\/track\/([^/]+)/)?.[1] ?? null;

let restored = false;
const save = () => {
  if (!restored) return; // don't clobber the saved session before it's been read
  const { tabs, active, sidebarOpen, sidebarWidth } = useTabs.getState();
  void kv.set(KEY, { tabs, active, sidebarOpen, sidebarWidth });
};
useTabs.subscribe(save);

type SavedTab = Partial<WorkspaceTab> & { id: string; trackId?: string | null };

/** Restore tabs from the last session; returns the route to show if the URL is just "/". */
export async function restoreTabs(): Promise<string | null> {
  const saved = await kv.get<Omit<TabsState, 'tabs'> & { tabs: SavedTab[] }>(KEY);
  restored = true;
  if (!saved?.tabs?.length) return null;
  // Older sessions stored { trackId } per tab.
  const tabs = saved.tabs.map<WorkspaceTab>((t) => ({
    id: t.id,
    path: t.path && isTabPath(t.path) ? t.path : t.trackId ? `/track/${t.trackId}` : HOME,
    back: (t.back ?? []).filter(isTabPath),
  }));
  const active = tabs.some((t) => t.id === saved.active) ? saved.active : tabs[0]!.id;
  useTabs.setState({
    tabs,
    active,
    sidebarOpen: saved.sidebarOpen ?? true,
    sidebarWidth: clampSidebar(saved.sidebarWidth ?? SIDEBAR_DEFAULT),
  });
  const t = tabs.find((x) => x.id === active);
  return t && t.path !== HOME ? t.path : null;
}

const go = (path: string) => router.push(path as '/');

/** Set while we navigate to a path ourselves (tab switch, back) so it isn't recorded as history. */
let quiet: string | null = null;
const goQuiet = (path: string) => {
  quiet = path;
  go(path);
};

/** Called whenever the route changes, so the active tab mirrors what's on screen. */
export function syncTabsToPath(path: string) {
  if (!isTabPath(path)) return; // settings etc. leave tabs alone
  const { tabs, active } = useTabs.getState();
  const wasQuiet = quiet === path;
  quiet = null;
  const trackId = trackIdOf(path);
  if (trackId && !wasQuiet) {
    const existing = tabs.find((t) => t.path === path);
    if (existing && existing.id !== active) {
      useTabs.setState({ active: existing.id });
      return;
    }
  }
  useTabs.setState({
    tabs: tabs.map((t) => {
      if (t.id !== active || t.path === path) return t;
      return { ...t, path, back: wasQuiet ? t.back : [...t.back, t.path].slice(-BACK_LIMIT) };
    }),
  });
}

export function activateTab(id: string) {
  const tab = useTabs.getState().tabs.find((t) => t.id === id);
  if (!tab) return;
  useTabs.setState({ active: id });
  goQuiet(tab.path);
}

/** Back within the active tab. */
export function tabBack() {
  const { tabs, active } = useTabs.getState();
  const tab = tabs.find((t) => t.id === active);
  const prev = tab?.back.at(-1);
  if (!tab || !prev) return;
  useTabs.setState({ tabs: tabs.map((t) => (t.id === active ? { ...t, path: prev, back: t.back.slice(0, -1) } : t)) });
  goQuiet(prev);
}

export function openInNewTab(path: string) {
  const existing = useTabs.getState().tabs.find((t) => t.path === path);
  if (existing) return activateTab(existing.id);
  const tab = newTab(path);
  useTabs.setState((s) => ({ tabs: [...s.tabs, tab], active: tab.id }));
  goQuiet(path);
}

export const openTrackInNewTab = (trackId: string) => openInNewTab(`/track/${trackId}`);

export function newEmptyTab() {
  const tab = newTab();
  useTabs.setState((s) => ({ tabs: [...s.tabs, tab], active: tab.id }));
  goQuiet(HOME);
}

export function closeTab(id: string) {
  const { tabs, active } = useTabs.getState();
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (tabs.length === 1) {
    // Closing the last tab sends it back to the library.
    useTabs.setState({ tabs: [{ ...tabs[0]!, path: HOME, back: [] }] });
    goQuiet(HOME);
    return;
  }
  const rest = tabs.filter((t) => t.id !== id);
  if (id !== active) {
    useTabs.setState({ tabs: rest });
    return;
  }
  const next = rest[Math.min(i, rest.length - 1)]!;
  useTabs.setState({ tabs: rest, active: next.id });
  goQuiet(next.path);
}

/** Back to whatever the active tab shows (e.g. closing settings). */
export function showActiveTab() {
  const { tabs, active } = useTabs.getState();
  goQuiet(tabs.find((t) => t.id === active)?.path ?? HOME);
}

export function cycleTab(dir: 1 | -1) {
  const { tabs, active } = useTabs.getState();
  const i = tabs.findIndex((t) => t.id === active);
  activateTab(tabs[(i + dir + tabs.length) % tabs.length]!.id);
}

/** Point tabs at pages that no longer exist (deleted track or collection) back to the library. */
export function pruneTabs(exists: (path: string) => boolean) {
  const { tabs } = useTabs.getState();
  const ok = (p: string) => !isTabPath(p) || exists(p);
  if (tabs.every((t) => ok(t.path) && t.back.every(ok))) return;
  useTabs.setState({ tabs: tabs.map((t) => ({ ...t, path: ok(t.path) ? t.path : HOME, back: t.back.filter(ok) })) });
}

const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
export const setSidebarWidth = (w: number) => useTabs.setState({ sidebarWidth: clampSidebar(w) });

export const toggleSidebar = () => useTabs.setState((s) => ({ sidebarOpen: !s.sidebarOpen }));
