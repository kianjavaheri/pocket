import { router } from 'expo-router';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { kv } from '@/lib/storage';
import type { SongView } from '../ViewSwitch';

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
  /** Paths visited after going back, most-recent-back last. */
  forward: string[];
  /** The tab group it's in (tabs of a group always sit together). */
  groupId?: string | null;
  /** How songs look in this tab, when that isn't how they look everywhere (songView.ts). */
  view?: SongView;
}

/** Like Chrome's tab groups: a named, coloured run of tabs that can fold up. */
export interface TabGroup {
  id: string;
  name: string;
  color: string;
  collapsed: boolean;
}

/** Top-level item in the tab strip: either a loose tab or a group (treated like a tab). */
export type StripItem = { kind: 'tab'; id: string } | { kind: 'group'; id: string };

/** Snapshot of a recently-closed tab kept briefly so TabBar can slide it shut. */
export interface ClosingTab {
  tab: WorkspaceTab;
  groupId: string | null;
  beforeTabId: string | null;
  beforeStrip: StripItem | null;
}

/** Tab ids created interactively (not restored), consumed once by TabBar for its slide-in animation. */
export const openingTabs = new Set<string>();

interface TabsState {
  tabs: WorkspaceTab[];
  groups: TabGroup[];
  /** Left-to-right order of top-level strip items (loose tabs and groups, empty or not). */
  order: StripItem[];
  /** Recently closed tabs animating out (not saved). */
  closing: ClosingTab[];
  active: string;
  sidebarOpen: boolean;
  sidebarWidth: number;
  /** The queue, at the right of the window. */
  queueOpen: boolean;
  /** True once saved tabs have been loaded (so restored tabs don't play open animations). */
  restored: boolean;
  /** ⌘-clicked tabs, for acting on several at once (not saved). */
  selected: string[];
  /** Group whose name is being typed on its chip (not saved). */
  editingGroup: string | null;
}

export const SIDEBAR_DEFAULT = 260;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 420;
const HOME = '/';
const BACK_LIMIT = 30;

const KEY = 'pocket.desktop.tabs';
const newTab = (path = HOME): WorkspaceTab => ({ id: Math.random().toString(36).slice(2, 10), path, back: [], forward: [] });
const first = newTab();

export const useTabs = create<TabsState>(() => ({
  tabs: [first],
  groups: [],
  order: [{ kind: 'tab', id: first.id }],
  closing: [],
  active: first.id,
  sidebarOpen: true,
  sidebarWidth: SIDEBAR_DEFAULT,
  queueOpen: false,
  restored: false,
  selected: [],
  editingGroup: null,
}));

/** Pages that live inside a workspace tab (settings doesn't). */
export const isTabPath = (path: string) =>
  path === '/' || /^\/(track|status|tag|collections)(\/|$)/.test(path) || path === '/recent' || path === '/review' || path === '/todo' || path === '/deleted' || path === '/editor' || path === '/files';

export const trackIdOf = (path: string) => path.match(/^\/track\/([^/]+)/)?.[1] ?? null;

const stripKey = (item: StripItem) => `${item.kind}:${item.id}`;
const sameStrip = (a: StripItem, b: StripItem) => a.kind === b.kind && a.id === b.id;

/**
 * Keep `order` and `tabs` in sync:
 * - Every loose tab and every group (even empty) has exactly one slot in `order`.
 * - `tabs` is ordered left-to-right following `order`, with each group's tabs contiguous in their
 *   relative order.
 */
function normalize(
  rawTabs: WorkspaceTab[],
  groups: TabGroup[],
  rawOrder: StripItem[],
): { tabs: WorkspaceTab[]; order: StripItem[] } {
  const groupIds = new Set(groups.map((g) => g.id));
  const cleanTabs = rawTabs.map((t) => (t.groupId && !groupIds.has(t.groupId) ? { ...t, groupId: null } : t));
  const tabById = new Map(cleanTabs.map((t) => [t.id, t]));

  const order: StripItem[] = [];
  const seen = new Set<string>();
  const push = (item: StripItem) => {
    const k = stripKey(item);
    if (seen.has(k)) return;
    seen.add(k);
    order.push(item);
  };

  for (const item of rawOrder) {
    if (item.kind === 'tab') {
      const t = tabById.get(item.id);
      if (t && !t.groupId) push(item);
    } else if (groupIds.has(item.id)) {
      push(item);
    }
  }
  // Any loose tab or group missing from `rawOrder` (e.g. legacy saved state) slots in at the end.
  for (const t of cleanTabs) {
    if (!t.groupId) push({ kind: 'tab', id: t.id });
    else push({ kind: 'group', id: t.groupId });
  }
  for (const g of groups) push({ kind: 'group', id: g.id });

  const tabs: WorkspaceTab[] = [];
  for (const item of order) {
    if (item.kind === 'tab') {
      const t = tabById.get(item.id);
      if (t) tabs.push(t);
    } else {
      for (const t of cleanTabs) if (t.groupId === item.id) tabs.push(t);
    }
  }
  return { tabs, order };
}

let restored = false;
const save = () => {
  if (!restored) return; // don't clobber the saved session before it's been read
  const { tabs, groups, order, active, sidebarOpen, sidebarWidth, queueOpen } = useTabs.getState();
  void kv.set(KEY, { tabs, groups, order, active, sidebarOpen, sidebarWidth, queueOpen });
};
useTabs.subscribe(save);

type SavedTab = Partial<WorkspaceTab> & { id: string; trackId?: string | null };

/** Restore tabs from the last session; returns the route to show if the URL is just "/". */
export async function restoreTabs(): Promise<string | null> {
  const saved = await kv.get<Partial<Omit<TabsState, 'tabs'>> & { tabs: SavedTab[] }>(KEY);
  restored = true;
  if (!saved?.tabs?.length) {
    useTabs.setState({ restored: true });
    return null;
  }
  // Older sessions stored { trackId } per tab.
  const rawTabs = saved.tabs.map<WorkspaceTab>((t) => ({
    id: t.id,
    path: t.path && isTabPath(t.path) ? t.path : t.trackId ? `/track/${t.trackId}` : HOME,
    back: (t.back ?? []).filter(isTabPath),
    forward: (t.forward ?? []).filter(isTabPath),
    groupId: t.groupId ?? null,
    view: t.view === 'listen' || t.view === 'details' ? t.view : undefined,
  }));
  const groups = saved.groups ?? [];
  const { tabs, order } = normalize(rawTabs, groups, saved.order ?? []);
  const active = saved.active && tabs.some((t) => t.id === saved.active) ? saved.active : tabs[0]!.id;
  useTabs.setState({
    tabs,
    groups,
    order,
    active,
    restored: true,
    sidebarOpen: saved.sidebarOpen ?? true,
    sidebarWidth: clampSidebar(saved.sidebarWidth ?? SIDEBAR_DEFAULT),
    queueOpen: saved.queueOpen ?? false,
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

/** The browser's own Back or Forward just moved the page. */
let popped = false;
// The iPhone loads this file too, and has a `window` without addEventListener.
if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('popstate', () => (popped = true));

/** Move the active tab one step through its own history (the page itself is up to the caller). */
function step(dir: 'back' | 'forward'): string | null {
  const { tabs, active } = useTabs.getState();
  const tab = tabs.find((t) => t.id === active);
  const to = tab?.[dir].at(-1);
  if (!tab || !to) return null;
  const other = dir === 'back' ? 'forward' : 'back';
  const moved = { ...tab, path: to, [dir]: tab[dir].slice(0, -1), [other]: [...tab[other], tab.path].slice(-BACK_LIMIT) };
  useTabs.setState({ tabs: tabs.map((t) => (t.id === active ? moved : t)) });
  return to;
}

/** Called whenever the route changes, so the active tab mirrors what's on screen. */
export function syncTabsToPath(path: string) {
  const wasPopped = popped;
  popped = false;
  if (!isTabPath(path)) return; // settings etc. leave tabs alone
  const { tabs, active } = useTabs.getState();
  const wasQuiet = quiet === path;
  quiet = null;
  if (wasPopped && !wasQuiet) {
    // Browser Back lands on this tab's last page, or on the tab you were in before it.
    const tab = tabs.find((t) => t.id === active);
    if (tab?.path === path) return;
    if (tab?.back.at(-1) === path) return void step('back');
    if (tab?.forward.at(-1) === path) return void step('forward');
    const other = tabs.find((t) => t.path === path);
    if (other) return useTabs.setState({ active: other.id });
  }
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
      return {
        ...t,
        path,
        back: wasQuiet ? t.back : [...t.back, t.path].slice(-BACK_LIMIT),
        forward: wasQuiet ? t.forward : [],
      };
    }),
  });
}

export function activateTab(id: string) {
  const tab = useTabs.getState().tabs.find((t) => t.id === id);
  if (!tab) return;
  // A folded group opens up to show the tab you switched to.
  useTabs.setState((s) => ({
    active: id,
    selected: [],
    groups: s.groups.map((g) => (g.id === tab.groupId && g.collapsed ? { ...g, collapsed: false } : g)),
  }));
  goQuiet(tab.path);
}

/** Back within the active tab. */
export function tabBack() {
  const prev = step('back');
  if (prev) goQuiet(prev);
}

/** Forward within the active tab. */
export function tabForward() {
  const next = step('forward');
  if (next) goQuiet(next);
}

/** Open a path in a new tab at the right end of the strip (after any groups and tabs). */
export function openInNewTab(path: string, activate = true) {
  const { tabs, groups, order } = useTabs.getState();
  const existing = tabs.find((t) => t.path === path);
  if (existing) {
    if (activate) activateTab(existing.id);
    return;
  }
  const tab = newTab(path);
  openingTabs.add(tab.id);
  const next = normalize([...tabs, tab], groups, [...order, { kind: 'tab', id: tab.id }]);
  useTabs.setState({ ...next, ...(activate ? { active: tab.id } : {}) });
  if (activate) goQuiet(path);
}

export const openTrackInNewTab = (trackId: string, activate = true) => openInNewTab(`/track/${trackId}`, activate);

/** Add a track from the library directly into a tab group (moving its existing tab if already open). */
export function openTrackInGroup(trackId: string, groupId: string) {
  const path = `/track/${trackId}`;
  const { tabs, groups, order } = useTabs.getState();
  if (!groups.some((g) => g.id === groupId)) return;
  const existing = tabs.find((t) => t.path === path);
  if (existing) {
    addTabsToGroup([existing.id], groupId);
    return;
  }
  const tab: WorkspaceTab = { ...newTab(path), groupId };
  const wasCollapsed = groups.find((g) => g.id === groupId)?.collapsed;
  if (!wasCollapsed) openingTabs.add(tab.id);
  const nextGroups = groups.map((g) => (g.id === groupId ? { ...g, collapsed: false } : g));
  const next = normalize([...tabs, tab], nextGroups, order);
  useTabs.setState({ ...next, groups: nextGroups, selected: [] });
}

export function newEmptyTab() {
  const { tabs, groups, order } = useTabs.getState();
  const tab = newTab();
  openingTabs.add(tab.id);
  const next = normalize([...tabs, tab], groups, [...order, { kind: 'tab', id: tab.id }]);
  useTabs.setState({ ...next, active: tab.id });
  goQuiet(HOME);
}

export function closeTab(id: string, animate = true) {
  const { tabs, groups, order, active, closing } = useTabs.getState();
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (tabs.length === 1) {
    // Closing the last tab sends it back to the library.
    const reset = { ...tabs[0]!, path: HOME, back: [], forward: [], groupId: null };
    const next = normalize([reset], groups, order.filter((o) => !(o.kind === 'tab' && o.id === id)).concat({ kind: 'tab', id: reset.id }));
    useTabs.setState({ ...next, selected: [] });
    goQuiet(HOME);
    return;
  }
  const victim = tabs[i]!;
  const group = victim.groupId ? groups.find((g) => g.id === victim.groupId) : undefined;
  let nextClosing = closing;
  if (animate && (!group || !group.collapsed)) {
    const groupTabs = group ? tabs.filter((t) => t.groupId === group.id) : [];
    const gi = group ? groupTabs.findIndex((t) => t.id === id) : -1;
    const beforeTabId = group ? (groupTabs[gi + 1]?.id ?? null) : null;
    const oi = !group ? order.findIndex((o) => o.kind === 'tab' && o.id === id) : -1;
    const beforeStrip = !group && oi >= 0 ? (order[oi + 1] ?? null) : null;
    nextClosing = [...closing.filter((c) => c.tab.id !== id), { tab: victim, groupId: group?.id ?? null, beforeTabId, beforeStrip }];
    setTimeout(() => {
      useTabs.setState((s) => ({ closing: s.closing.filter((c) => c.tab.id !== id) }));
    }, 240);
  }
  const rest = tabs.filter((t) => t.id !== id);
  const next = normalize(rest, groups, order);
  const selected = useTabs.getState().selected.filter((x) => x !== id);
  if (id !== active) {
    useTabs.setState({ ...next, closing: nextClosing, selected });
    return;
  }
  const target = next.tabs[Math.min(i, next.tabs.length - 1)]!;
  // Landing in a folded group opens it, so the tab you're on is always visible.
  const nextGroups = groups.map((g) => (g.id === target.groupId && g.collapsed ? { ...g, collapsed: false } : g));
  useTabs.setState({ ...next, groups: nextGroups, closing: nextClosing, active: target.id, selected });
  goQuiet(target.path);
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
  if (tabs.every((t) => ok(t.path) && t.back.every(ok) && t.forward.every(ok))) return;
  useTabs.setState({
    tabs: tabs.map((t) => ({ ...t, path: ok(t.path) ? t.path : HOME, back: t.back.filter(ok), forward: t.forward.filter(ok) })),
  });
}

/** When a track is merged as a version of another song, redirect open tabs pointing at the old id. */
export function replaceTrackInTabs(oldTrackId: string, newTrackId: string) {
  const oldPath = `/track/${oldTrackId}`;
  const newPath = `/track/${newTrackId}`;
  const { tabs } = useTabs.getState();
  if (!tabs.some((t) => t.path === oldPath || t.back.includes(oldPath) || t.forward.includes(oldPath))) return;
  const swap = (p: string) => (p === oldPath ? newPath : p);
  useTabs.setState({ tabs: tabs.map((t) => ({ ...t, path: swap(t.path), back: t.back.map(swap), forward: t.forward.map(swap) })) });
}

/** Follow playback: if the active tab is a track page, switch it in-place to `trackId`. */
export function followTrackInActiveTab(trackId: string) {
  const { tabs, active } = useTabs.getState();
  const tab = tabs.find((t) => t.id === active);
  const nextPath = `/track/${trackId}`;
  if (!tab || !trackIdOf(tab.path) || tab.path === nextPath) return;
  useTabs.setState({
    tabs: tabs.map((t) =>
      t.id === active
        ? { ...t, path: nextPath, back: [...t.back, t.path].slice(-BACK_LIMIT), forward: [] }
        : t,
    ),
  });
  goQuiet(nextPath);
}

const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
export const setSidebarWidth = (w: number) => useTabs.setState({ sidebarWidth: clampSidebar(w) });

/** `shown`: whether it's there now. In a small window the queue takes its place; asking for it closes that. */
export const toggleSidebar = (shown?: boolean) =>
  useTabs.setState((s) => (shown === false && s.sidebarOpen ? { queueOpen: false } : { sidebarOpen: !s.sidebarOpen }));

// ---------------------------------------------------------------- groups

/** Chrome's group colours, toned for the dark UI. */
export const GROUP_COLORS = ['#A8B8FF', '#C08CF7', '#F29BD4', '#F28B82', '#F6B07A', '#FADE85', '#9FE08A', '#93DDE6', '#DADCE0'];

const gid = () => `g${Math.random().toString(36).slice(2, 9)}`;

/** A new group, holding `tabIds` (or empty at the end of the strip), with its name field open on the chip. */
export function createGroup(tabIds: string[] = []): string {
  const { groups, tabs, order } = useTabs.getState();
  const used = new Set(groups.map((g) => g.color));
  const color = GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[groups.length % GROUP_COLORS.length]!;
  const group: TabGroup = { id: gid(), name: '', color, collapsed: false };
  const ids = new Set(tabIds);
  const nextTabs = tabs.map((t) => (ids.has(t.id) ? { ...t, groupId: group.id } : t));
  const nextGroups = [...groups, group];

  // Put the group where the first chosen tab sat (or at the right end when creating an empty group).
  let nextOrder: StripItem[];
  if (ids.size) {
    const firstAt = order.findIndex((o) => (o.kind === 'tab' && ids.has(o.id)) || (o.kind === 'group' && tabs.some((t) => t.groupId === o.id && ids.has(t.id))));
    const at = firstAt < 0 ? order.length : firstAt;
    nextOrder = [...order.slice(0, at), { kind: 'group', id: group.id }, ...order.slice(at)];
  } else {
    nextOrder = [...order, { kind: 'group', id: group.id }];
  }

  const normalized = normalize(nextTabs, nextGroups, nextOrder);
  useTabs.setState({ ...normalized, groups: nextGroups, editingGroup: group.id, selected: [] });
  return group.id;
}

export function addTabsToGroup(tabIds: string[], groupId: string, beforeTabId: string | null = null) {
  const { tabs, groups, order } = useTabs.getState();
  if (!groups.some((g) => g.id === groupId)) return;
  const ids = new Set(tabIds);
  const moving = tabs.filter((t) => ids.has(t.id)).map((t) => ({ ...t, groupId }));
  if (!moving.length) return;
  if (beforeTabId && ids.has(beforeTabId)) return; // dropped back on itself: it's already there
  const rest = tabs.filter((t) => !ids.has(t.id));
  let at: number;
  if (beforeTabId) {
    const idx = rest.findIndex((t) => t.id === beforeTabId);
    at = idx < 0 ? rest.length : idx;
  } else {
    const lastOfGroup = rest.map((t) => t.groupId).lastIndexOf(groupId);
    at = lastOfGroup < 0 ? rest.length : lastOfGroup + 1;
  }
  const nextGroups = groups.map((g) => (g.id === groupId ? { ...g, collapsed: false } : g));
  const normalized = normalize([...rest.slice(0, at), ...moving, ...rest.slice(at)], nextGroups, order);
  useTabs.setState({ ...normalized, groups: nextGroups, selected: [] });
}

/** Out of their group, placed in the strip immediately after the group. */
export function removeFromGroup(tabIds: string[]) {
  const { tabs, groups, order } = useTabs.getState();
  const ids = new Set(tabIds);
  const moving = tabs.filter((t) => ids.has(t.id));
  if (!moving.length) return;
  const groupId = moving[0]?.groupId;
  const nextTabs = tabs.map((t) => (ids.has(t.id) ? { ...t, groupId: null } : t));
  const gAt = groupId ? order.findIndex((o) => o.kind === 'group' && o.id === groupId) : -1;
  const inserted: StripItem[] = moving.map((t) => ({ kind: 'tab', id: t.id }));
  const at = gAt < 0 ? order.length : gAt + 1;
  const nextOrder = [...order.slice(0, at), ...inserted, ...order.slice(at)];
  const normalized = normalize(nextTabs, groups, nextOrder);
  useTabs.setState({ ...normalized, selected: [] });
}

export const updateGroup = (id: string, patch: Partial<Omit<TabGroup, 'id'>>) =>
  useTabs.setState((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));

export const editGroupName = (id: string | null) => useTabs.setState({ editingGroup: id });

export function toggleGroupCollapsed(id: string) {
  const { groups, tabs, active } = useTabs.getState();
  const g = groups.find((x) => x.id === id);
  if (!g) return;
  updateGroup(id, { collapsed: !g.collapsed });
  // Folding away the tab you're on: move to the nearest tab outside the group.
  if (!g.collapsed && tabs.find((t) => t.id === active)?.groupId === id) {
    const i = tabs.findIndex((t) => t.id === active);
    const outside = [...tabs.slice(i + 1), ...tabs.slice(0, i).reverse()].find((t) => t.groupId !== id);
    if (outside) {
      useTabs.setState({ active: outside.id });
      goQuiet(outside.path);
    }
  }
}

/** The tabs stay in place; the group goes. */
export function ungroup(id: string) {
  const { tabs, groups, order } = useTabs.getState();
  const members: StripItem[] = tabs.filter((t) => t.groupId === id).map((t) => ({ kind: 'tab', id: t.id }));
  const nextTabs = tabs.map((t) => (t.groupId === id ? { ...t, groupId: null } : t));
  const nextGroups = groups.filter((g) => g.id !== id);
  const nextOrder = order.flatMap((o) => (o.kind === 'group' && o.id === id ? members : [o]));
  const normalized = normalize(nextTabs, nextGroups, nextOrder);
  useTabs.setState({ ...normalized, groups: nextGroups });
}

/** The group and its tabs. */
export function deleteGroup(id: string) {
  const ids = useTabs.getState().tabs.filter((t) => t.groupId === id).map((t) => t.id);
  for (const tid of ids) closeTab(tid, false);
  const { tabs, groups, order, closing } = useTabs.getState();
  const nextGroups = groups.filter((g) => g.id !== id);
  const nextTabs = tabs.map((t) => (t.groupId === id ? { ...t, groupId: null } : t));
  const normalized = normalize(nextTabs, nextGroups, order.filter((o) => !(o.kind === 'group' && o.id === id)));
  useTabs.setState({ ...normalized, groups: nextGroups, closing: closing.filter((c) => c.groupId !== id) });
}

export function newTabInGroup(groupId: string) {
  const { tabs, groups, order } = useTabs.getState();
  const tab: WorkspaceTab = { ...newTab(), groupId };
  const wasCollapsed = groups.find((g) => g.id === groupId)?.collapsed;
  if (!wasCollapsed) openingTabs.add(tab.id);
  const nextGroups = groups.map((g) => (g.id === groupId ? { ...g, collapsed: false } : g));
  const normalized = normalize([...tabs, tab], nextGroups, order);
  useTabs.setState({ ...normalized, groups: nextGroups, active: tab.id });
  goQuiet(HOME);
}

export function closeTabs(ids: string[]) {
  for (const id of ids) closeTab(id);
}

export function closeOtherTabs(keep: string[]) {
  closeTabs(useTabs.getState().tabs.filter((t) => !keep.includes(t.id)).map((t) => t.id));
}

/** ⌘-click: pick tabs to group or close together. */
export function toggleTabSelected(id: string) {
  useTabs.setState((s) => {
    // The tab you're on counts as picked once you start ⌘-clicking others.
    const base = s.selected.length ? s.selected : [s.active];
    return { selected: base.includes(id) ? base.filter((x) => x !== id) : [...base, id] };
  });
}

/**
 * Move a loose (or formerly grouped) tab to a top-level spot in the strip, before `before` (or at the end).
 */
export function moveTabToStrip(tabId: string, before: StripItem | null) {
  const { tabs, groups, order } = useTabs.getState();
  if (!tabs.some((t) => t.id === tabId)) return;
  if (before?.kind === 'tab' && before.id === tabId) return;
  const nextTabs = tabs.map((t) => (t.id === tabId ? { ...t, groupId: null } : t));
  const rest = order.filter((o) => !(o.kind === 'tab' && o.id === tabId));
  const at = before ? rest.findIndex((o) => sameStrip(o, before)) : rest.length;
  const idx = at < 0 ? rest.length : at;
  const nextOrder = [...rest.slice(0, idx), { kind: 'tab' as const, id: tabId }, ...rest.slice(idx)];
  useTabs.setState(normalize(nextTabs, groups, nextOrder));
}

/** Move a whole group along the strip (treating it like a tab), before `before` (or at the end). */
export function moveGroup(groupId: string, before: StripItem | null) {
  const { tabs, groups, order } = useTabs.getState();
  if (!groups.some((g) => g.id === groupId)) return;
  if (before?.kind === 'group' && before.id === groupId) return;
  const rest = order.filter((o) => !(o.kind === 'group' && o.id === groupId));
  const at = before ? rest.findIndex((o) => sameStrip(o, before)) : rest.length;
  const idx = at < 0 ? rest.length : at;
  const nextOrder = [...rest.slice(0, idx), { kind: 'group' as const, id: groupId }, ...rest.slice(idx)];
  useTabs.setState(normalize(tabs, groups, nextOrder));
}
