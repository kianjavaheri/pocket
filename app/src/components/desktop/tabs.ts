import { router } from 'expo-router';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { isPhoneBrowser } from '@/lib/device';
import { kv } from '@/lib/storage';
import { trackById } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { openPalette } from './paletteStore';

/**
 * Tabs are songs, and people, who are nowhere on the left (desktop). Everything that is there (the library, a status,
 * a tag, a collection, to-do, the editor…) is a place: it's shown without a tab, in `place`, which has a history of its own. The URL says what's on screen; going to
 * a song opens its tab or switches to it, going to a place leaves the tabs as they are.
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
  /** Small, at the left of the others, and not closed by accident. Never in a group. */
  pinned?: boolean;
  /** Where it was opened from: Back goes there once it has nothing of its own to go back to. */
  from?: string;
}

/** `active` while a place is on screen, not a song. */
export const PLACE = 'place';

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

export type SidebarGroup = 'status' | 'tags' | 'collections';

interface TabsState {
  tabs: WorkspaceTab[];
  groups: TabGroup[];
  /** Left-to-right order of top-level strip items (loose tabs and groups, empty or not). */
  order: StripItem[];
  /** Recently closed tabs animating out (not saved). */
  closing: ClosingTab[];
  /** The tab that's on, or PLACE. */
  active: string;
  /** What was last looked at on the left. */
  place: WorkspaceTab;
  /** Back went from this tab to `at`: Forward goes to it again (not saved). */
  returned: { tab: string; at: string } | null;
  /** ⌘W was pressed on this pinned tab: once more closes it (not saved). */
  closeAsked: string | null;
  sidebarOpen: boolean;
  sidebarWidth: number;
  /** Groups in the sidebar that are folded up. In the narrow one they aren't there at all. */
  folded: SidebarGroup[];
  /** The queue, at the right of the window. */
  queueOpen: boolean;
  queueWidth: number;
  /** A song's versions or stems are shown as a list, not as buttons (track/[id].tsx). */
  versionsOpen: boolean;
  stemsOpen: boolean;
  /** The tab bar is put away (⇧⌘B). */
  tabsHidden: boolean;
  /** The listening screen lies over the page (Listening.tsx; not saved). */
  listening: boolean;
  /** True once saved tabs have been loaded (so restored tabs don't play open animations). */
  restored: boolean;
  /** ⌘-clicked tabs, for acting on several at once (not saved). */
  selected: string[];
  /** Group whose name is being typed on its chip (not saved). */
  editingGroup: string | null;
  /** The group that was clicked last, until something else is: ⌘W closes it (not saved). */
  pickedGroup: string | null;
}

export const SIDEBAR_DEFAULT = 260;
export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 420;
export const QUEUE_DEFAULT = 320;
export const QUEUE_MIN = 260;
export const QUEUE_MAX = 520;
const HOME = '/';
const BACK_LIMIT = 30;

const KEY = 'pocket.desktop.tabs';
const newTab = (path: string): WorkspaceTab => ({ id: Math.random().toString(36).slice(2, 10), path, back: [], forward: [] });
const placeAt = (path: string): WorkspaceTab => ({ id: PLACE, path, back: [], forward: [] });

export const useTabs = create<TabsState>(() => ({
  tabs: [],
  groups: [],
  order: [],
  closing: [],
  active: PLACE,
  place: placeAt(HOME),
  returned: null,
  closeAsked: null,
  sidebarOpen: true,
  sidebarWidth: SIDEBAR_DEFAULT,
  folded: [],
  queueOpen: false,
  queueWidth: QUEUE_DEFAULT,
  versionsOpen: false,
  stemsOpen: false,
  tabsHidden: false,
  listening: false,
  restored: false,
  selected: [],
  editingGroup: null,
  pickedGroup: null,
}));

/** Pages of the workspace: songs and places (settings isn't one). */
export const isTabPath = (path: string) =>
  path === '/' || /^\/(track|status|tag|person|collections)(\/|$)/.test(path) || path === '/recent' || path === '/review' || path === '/todo' || path === '/comments' || path === '/deleted' || path === '/editor' || path === '/files';

export const trackIdOf = (path: string) => path.match(/^\/track\/([^/]+)/)?.[1] ?? null;
/** Whose page it is, however the address is written. */
export function personOf(path: string): string | null {
  const name = path.match(/^\/person\/([^/]+)/)?.[1];
  if (!name) return null;
  try {
    return decodeURIComponent(name);
  } catch {
    return name; // a % that's really in the name
  }
}
const written = (path: string) => {
  const name = personOf(path);
  return name === null ? path : `/person/${encodeURIComponent(name)}`;
};
/** It's shown in a tab. */
const hasTab = (path: string) => trackIdOf(path) !== null || personOf(path) !== null;

/** What's on screen: the song's tab, or the place. */
export const hereOf = (s: Pick<TabsState, 'tabs' | 'active' | 'place'>) => s.tabs.find((t) => t.id === s.active) ?? s.place;
const spotOf = (s: Pick<TabsState, 'tabs' | 'active' | 'place'>) => `${s.active} ${hereOf(s).path}`;
export const canGoBack = (s: TabsState) => s.active !== PLACE || s.place.back.length > 0;
const returnedTo = (s: TabsState) => (s.returned?.at === spotOf(s) ? s.tabs.find((t) => t.id === s.returned!.tab) : undefined);
export const canGoForward = (s: TabsState) => hereOf(s).forward.length > 0 || !!returnedTo(s);

const stripKey = (item: StripItem) => `${item.kind}:${item.id}`;
const sameStrip = (a: StripItem, b: StripItem) => a.kind === b.kind && a.id === b.id;

/**
 * Keep `order` and `tabs` in sync:
 * - Every loose tab and every group (even empty) has exactly one slot in `order`.
 * - `tabs` is ordered left-to-right following `order`, with each group's tabs contiguous in their
 *   relative order.
 * - Pinned tabs come first, wherever they (or others) were put.
 */
function normalize(
  rawTabs: WorkspaceTab[],
  groups: TabGroup[],
  rawOrder: StripItem[],
): { tabs: WorkspaceTab[]; order: StripItem[] } {
  const groupIds = new Set(groups.map((g) => g.id));
  const cleanTabs = rawTabs.map((t) => (t.groupId && (t.pinned || !groupIds.has(t.groupId)) ? { ...t, groupId: null } : t));
  const tabById = new Map(cleanTabs.map((t) => [t.id, t]));

  const slots: StripItem[] = [];
  const seen = new Set<string>();
  const push = (item: StripItem) => {
    const k = stripKey(item);
    if (seen.has(k)) return;
    seen.add(k);
    slots.push(item);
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
  const isPinned = (o: StripItem) => o.kind === 'tab' && !!tabById.get(o.id)?.pinned;
  const order = [...slots.filter(isPinned), ...slots.filter((o) => !isPinned(o))];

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
  const { tabs, groups, order, active, place, sidebarOpen, sidebarWidth, folded, queueOpen, queueWidth, versionsOpen, stemsOpen, tabsHidden } = useTabs.getState();
  void kv.set(KEY, { tabs, groups, order, active, place, sidebarOpen, sidebarWidth, folded, queueOpen, queueWidth, versionsOpen, stemsOpen, tabsHidden });
};
useTabs.subscribe(save);

type SavedTab = Partial<WorkspaceTab> & { id: string; trackId?: string | null };

/** Restore tabs from the last session; returns the route to show if the URL is just "/". */
export async function restoreTabs(): Promise<string | null> {
  const saved = await kv.get<Partial<Omit<TabsState, 'tabs'>> & { tabs: SavedTab[] }>(KEY);
  restored = true;
  if (!saved?.tabs) {
    useTabs.setState({ restored: true });
    return null;
  }
  // Older sessions stored { trackId } per tab.
  const all = saved.tabs.map<WorkspaceTab>((t) => ({
    id: t.id,
    path: t.path && isTabPath(t.path) ? t.path : t.trackId ? `/track/${t.trackId}` : HOME,
    back: (t.back ?? []).filter(hasTab),
    forward: (t.forward ?? []).filter(hasTab),
    groupId: t.groupId ?? null,
    pinned: !!t.pinned,
    from: t.from,
  }));
  // Until December 2026 places had tabs too. The one that was on is where you are now.
  const songs = all.filter((t) => hasTab(t.path));
  const emptied = new Set(all.filter((t) => !hasTab(t.path) && !songs.some((x) => x.groupId === t.groupId)).map((t) => t.groupId));
  const groups = (saved.groups ?? []).filter((g) => !emptied.has(g.id));
  const last = all.find((t) => t.id === saved.active);
  const active = last && hasTab(last.path) ? last.id : PLACE;
  const placed = (p: string) => isTabPath(p) && !hasTab(p);
  const place = saved.place && placed(saved.place.path)
    ? { ...placeAt(saved.place.path), back: (saved.place.back ?? []).filter(placed), forward: (saved.place.forward ?? []).filter(placed) }
    : placeAt(last && placed(last.path) ? last.path : HOME);
  useTabs.setState({
    ...normalize(songs, groups, saved.order ?? []),
    groups,
    active,
    place,
    restored: true,
    sidebarOpen: saved.sidebarOpen ?? true,
    sidebarWidth: clampSidebar(saved.sidebarWidth ?? SIDEBAR_DEFAULT),
    folded: saved.folded ?? [],
    queueOpen: saved.queueOpen ?? false,
    queueWidth: clampQueue(saved.queueWidth ?? QUEUE_DEFAULT),
    versionsOpen: saved.versionsOpen ?? false,
    stemsOpen: saved.stemsOpen ?? false,
    tabsHidden: saved.tabsHidden ?? false,
  });
  const { path } = hereOf(useTabs.getState());
  return path !== HOME ? path : null;
}

/** `fold`: to say which way. */
export const foldGroup = (id: SidebarGroup, fold = !useTabs.getState().folded.includes(id)) =>
  useTabs.setState((s) => ({ folded: [...s.folded.filter((x) => x !== id), ...(fold ? [id] : [])] }));

const go = (path: string) => router.push(path as '/');

/** Set while we go to a path ourselves (tab switch, back), so it isn't recorded as history. */
let quiet: string | null = null;
const goQuiet = (path: string) => {
  quiet = path;
  go(path);
};

/** The browser's own Back or Forward just moved the page. */
let popped = false;
// The iPhone loads this file too, and has a `window` without addEventListener.
if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('popstate', () => (popped = true));

const patchHere = (s: TabsState, next: WorkspaceTab): Partial<TabsState> => (s.active === PLACE ? { place: next } : { tabs: s.tabs.map((t) => (t.id === s.active ? next : t)) });

/** Move what's on screen one step through its own history (the page itself is up to the caller). */
function step(dir: 'back' | 'forward'): string | null {
  const s = useTabs.getState();
  const here = hereOf(s);
  const to = here[dir].at(-1);
  if (!to) return null;
  const other = dir === 'back' ? 'forward' : 'back';
  useTabs.setState(patchHere(s, { ...here, path: to, [dir]: here[dir].slice(0, -1), [other]: [...here[other], here.path].slice(-BACK_LIMIT) }));
  return to;
}

/** A phone has no tabs to see: the songs behind you are only there to go back to. */
const tidied = () => (isPhoneBrowser ? { tabs: [], order: [], groups: [] } : null);

/** Called whenever the route changes, so the tabs and the place mirror what's on screen. */
export function syncTabsToPath(shown: string) {
  const path = written(shown);
  const wasPopped = popped;
  popped = false;
  if (!isTabPath(path)) return; // settings etc. leave tabs alone
  const s = useTabs.getState();
  const here = hereOf(s);
  const wasQuiet = quiet === path;
  quiet = null;
  if (here.path === path) return;
  if (wasPopped && !wasQuiet) {
    // Browser Back lands on the last page of what's on screen, or on what was there before it.
    if (here.back.at(-1) === path) return void step('back');
    if (here.forward.at(-1) === path) return void step('forward');
  }
  if (!hasTab(path)) {
    const { place } = s;
    justOpened = null;
    useTabs.setState({ ...tidied(), active: PLACE, place: place.path === path ? place : { ...place, path, back: [...place.back, place.path].slice(-BACK_LIMIT), forward: [] } });
    return;
  }
  const existing = s.tabs.find((t) => t.path === path);
  if (existing) switchTo(existing);
  else addTab(path, true);
}

/** The tab you're in was opened just now, from here: closing it goes back there. */
let justOpened: { id: string; from: string } | null = null;

/** A folded group opens up to show the tab you switched to. */
function switchTo(tab: WorkspaceTab) {
  if (justOpened?.id !== tab.id) justOpened = null;
  useTabs.setState((s) => ({
    active: tab.id,
    selected: [],
    listening: false,
    closeAsked: null,
    groups: s.groups.map((g) => (g.id === tab.groupId && g.collapsed ? { ...g, collapsed: false } : g)),
  }));
}

/** A tab at the right end of the strip (after any groups and tabs), or of a group. */
function addTab(path: string, activate: boolean, groupId?: string) {
  const { tabs, groups, order, active } = useTabs.getState();
  const tab: WorkspaceTab = { ...newTab(path), groupId, from: active };
  openingTabs.add(tab.id);
  useTabs.setState({ ...normalize([...tabs, tab], groups, groupId ? order : [...order, { kind: 'tab', id: tab.id }]), ...(activate ? { active: tab.id, selected: [], closeAsked: null } : null) });
  if (activate) justOpened = { id: tab.id, from: active };
  if (groupId) updateGroup(groupId, { collapsed: false });
}

export function activateTab(id: string) {
  const tab = useTabs.getState().tabs.find((t) => t.id === id);
  if (!tab) return;
  switchTo(tab);
  goQuiet(tab.path);
}

/** To the place on the left, as it was. */
function showPlace() {
  justOpened = null;
  useTabs.setState({ ...tidied(), active: PLACE, selected: [], listening: false, closeAsked: null });
  goQuiet(useTabs.getState().place.path);
}

/** Back in what's on screen. A song that has nothing to go back to was opened from somewhere: there. */
export function tabBack() {
  const prev = step('back');
  if (prev) return goQuiet(prev);
  const s = useTabs.getState();
  const tab = s.tabs.find((t) => t.id === s.active);
  if (!tab) return;
  const from = s.tabs.find((t) => t.id === tab.from);
  if (from) activateTab(from.id);
  else showPlace();
  useTabs.setState((now) => ({ returned: { tab: tab.id, at: spotOf(now) } }));
}

export function tabForward() {
  const s = useTabs.getState();
  const returned = returnedTo(s);
  if (returned) return activateTab(returned.id);
  const next = step('forward');
  if (next) goQuiet(next);
}

/** A song in a tab of its own, or the one it has already. */
export const openTrackInNewTab = (trackId: string, activate = true, groupId?: string) => openInTab(`/track/${trackId}`, activate, groupId);

/** The same for any page that's shown in a tab. */
export function openInTab(path: string, activate = true, groupId?: string) {
  const existing = useTabs.getState().tabs.find((t) => t.path === path);
  if (existing) {
    if (groupId) addTabsToGroup([existing.id], groupId);
    if (activate) activateTab(existing.id);
    return;
  }
  addTab(path, activate, groupId);
  if (activate) {
    useTabs.setState({ listening: false });
    goQuiet(path);
  }
}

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
  const tab: WorkspaceTab = { ...newTab(path), groupId, from: PLACE };
  const wasCollapsed = groups.find((g) => g.id === groupId)?.collapsed;
  if (!wasCollapsed) openingTabs.add(tab.id);
  const nextGroups = groups.map((g) => (g.id === groupId ? { ...g, collapsed: false } : g));
  const next = normalize([...tabs, tab], nextGroups, order);
  useTabs.setState({ ...next, groups: nextGroups, selected: [] });
}

/** Asks which song (or who) goes in it. */
export const newEmptyTab = () => openPalette({ tab: true });

export function closeTab(id: string, animate = true) {
  const { tabs, groups, order, active, closing, selected: picked } = useTabs.getState();
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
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
  const next = normalize(tabs.filter((t) => t.id !== id), groups, order);
  useTabs.setState({ ...next, closing: nextClosing, selected: picked.filter((x) => x !== id), closeAsked: null });
  if (id !== active) return;
  // Opened a moment ago: back to where that was. Else the tab beside it, or the page on the left when it was the last.
  const from = justOpened?.id === id ? justOpened.from : null;
  const target = from === PLACE ? undefined : (next.tabs.find((t) => t.id === from) ?? next.tabs[Math.min(i, next.tabs.length - 1)]);
  if (target) activateTab(target.id);
  else showPlace();
}

/** The song is gone: so is its tab. */
export function closeTrackTab(trackId: string) {
  for (const t of useTabs.getState().tabs.filter((x) => x.path === `/track/${trackId}`)) closeTab(t.id, false);
}

let askedAt = 0;
let unask: ReturnType<typeof setTimeout> | undefined;
/** How long the second ⌘W counts. */
const ASK_MS = 3000;

/** ⌘W: closes the group you clicked, else the tab you're in. A pinned one only when it's pressed twice. `close`: see lastInGroup.tsx. */
export function closeActive(close: (id: string) => void) {
  const s = useTabs.getState();
  if (s.groups.some((g) => g.id === s.pickedGroup)) return closeGroup(s.pickedGroup!);
  const tab = s.tabs.find((t) => t.id === s.active);
  if (!tab) return;
  const now = Date.now();
  if (tab.pinned && (s.closeAsked !== tab.id || now - askedAt < 120)) {
    askedAt = now;
    clearTimeout(unask);
    unask = setTimeout(() => useTabs.setState({ closeAsked: null }), ASK_MS);
    useTabs.setState({ closeAsked: tab.id });
    return;
  }
  close(tab.id);
}

/** Back to what was on screen (e.g. closing settings). */
export function showActiveTab() {
  goQuiet(hereOf(useTabs.getState()).path);
}

/** The ones you can see: not those in a folded group. */
const inSight = ({ tabs, groups }: TabsState) => {
  const folded = new Set(groups.filter((g) => g.collapsed).map((g) => g.id));
  return tabs.filter((t) => !t.groupId || !folded.has(t.groupId));
};

export function cycleTab(dir: 1 | -1) {
  const { tabs, active } = useTabs.getState();
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.id === active);
  // From a place: into the tabs, from that side.
  activateTab((i < 0 ? tabs.at(dir === 1 ? 0 : -1)! : tabs[(i + dir + tabs.length) % tabs.length]!).id);
}

/** ⌘1 to ⌘8: that tab, counted from the left. ⌘9: the last one, however many there are. */
export function jumpToTab(n: number): boolean {
  const tabs = inSight(useTabs.getState());
  const tab = n === 9 ? tabs.at(-1) : tabs[n - 1];
  if (tab) activateTab(tab.id);
  return !!tab;
}

export function pinTabs(ids: string[], pinned: boolean) {
  const { tabs, groups, order } = useTabs.getState();
  const next = tabs.map((t) => (ids.includes(t.id) ? { ...t, pinned, groupId: pinned ? null : t.groupId } : t));
  // Pinned it goes behind the ones that are already, and unpinned in front of the ones that aren't (normalize).
  const items = ids.map((id): StripItem => ({ kind: 'tab', id }));
  const rest = order.filter((o) => !(o.kind === 'tab' && ids.includes(o.id)));
  const at = rest.filter((o) => o.kind === 'tab' && tabs.some((t) => t.id === o.id && t.pinned)).length;
  useTabs.setState({ ...normalize(next, groups, [...rest.slice(0, at), ...items, ...rest.slice(at)]), selected: [], closeAsked: null });
}

/** Tabs of songs that no longer exist go away; a place that doesn't (a deleted collection) becomes the library. */
export function pruneTabs(exists: (path: string) => boolean) {
  const { tabs, groups, order, active, place } = useTabs.getState();
  const ok = (p: string) => !isTabPath(p) || exists(p);
  const fine = (t: WorkspaceTab) => ok(t.path) && t.back.every(ok) && t.forward.every(ok);
  if (tabs.every(fine) && fine(place)) return;
  const clean = (t: WorkspaceTab) => (fine(t) ? t : { ...t, path: ok(t.path) ? t.path : HOME, back: t.back.filter(ok), forward: t.forward.filter(ok) });
  const left = tabs.filter((t) => ok(t.path)).map(clean);
  const moved = !ok(place.path);
  useTabs.setState({ ...normalize(left, groups, order), place: clean(place) });
  if (active === PLACE ? moved : !left.some((t) => t.id === active)) showPlace();
}

/** When a track is merged as a version of another song, redirect open tabs pointing at the old id. */
export function replaceTrackInTabs(oldTrackId: string, newTrackId: string) {
  const oldPath = `/track/${oldTrackId}`;
  const newPath = `/track/${newTrackId}`;
  const { tabs, groups, order, active } = useTabs.getState();
  if (!tabs.some((t) => t.path === oldPath || t.back.includes(oldPath) || t.forward.includes(oldPath))) return;
  const swap = (p: string) => (p === oldPath ? newPath : p);
  // One tab is enough when the other song has its own.
  const own = tabs.find((t) => t.path === newPath);
  const old = own && tabs.find((t) => t.path === oldPath);
  const left = tabs.filter((t) => t !== old).map((t) => ({ ...t, path: swap(t.path), back: t.back.map(swap), forward: t.forward.map(swap) }));
  useTabs.setState({ ...normalize(left, groups, order), active: old?.id === active ? own!.id : active });
}

/** Follow playback: a song's page moves on to what plays. (Not a pinned one: that's there for its song.) */
export function followTrackInActiveTab(trackId: string) {
  const { tabs, active, listening } = useTabs.getState();
  if (listening) return; // when that closes
  const tab = tabs.find((t) => t.id === active);
  const nextPath = `/track/${trackId}`;
  // A song's page shows its stems in its own waveform.
  if (!tab || tab.pinned || !trackIdOf(tab.path) || tab.path === nextPath || trackById(trackId)?.parentId === trackIdOf(tab.path)) return;
  const own = tabs.find((t) => t.path === nextPath);
  if (own) return activateTab(own.id);
  useTabs.setState({ tabs: tabs.map((t) => (t.id === active ? { ...t, path: nextPath, back: [...t.back, t.path].slice(-BACK_LIMIT), forward: [] } : t)) });
  goQuiet(nextPath);
}

const clampSidebar = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
const clampQueue = (w: number) => Math.round(Math.min(QUEUE_MAX, Math.max(QUEUE_MIN, w)));
export const setQueueWidth = (w: number) => useTabs.setState({ queueWidth: clampQueue(w) });
export const setSidebarWidth = (w: number) => useTabs.setState({ sidebarWidth: clampSidebar(w) });

/** `shown`: whether all of it is there now. In a small window the queue takes its place; asking for it closes that. */
export const toggleSidebar = (shown?: boolean) =>
  useTabs.setState((s) => (shown === false && s.sidebarOpen ? { queueOpen: false } : { sidebarOpen: !s.sidebarOpen }));

let along = false;
const playingId = () => {
  const p = usePlayer.getState();
  return p.queue[p.index]?.trackId;
};
const pageOf = (s: TabsState) => trackIdOf(hereOf(s).path);

/** Over the page, with the song that's on (or the one whose page this is). */
export function openListening() {
  const page = pageOf(useTabs.getState());
  const now = playingId();
  if (!page && !now) return;
  along = !!page && (!now || now === page);
  useTabs.setState({ listening: true });
}

/** Back to the page. A song's page has gone along with what played meanwhile. */
export function closeListening() {
  useTabs.setState({ listening: false });
  const now = playingId();
  if (now && (along || usePlayer.getState().followPlayback)) followTrackInActiveTab(now);
}

export const toggleTabBar = () => useTabs.setState((s) => ({ tabsHidden: !s.tabsHidden }));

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
  const nextTabs = tabs.map((t) => (ids.has(t.id) ? { ...t, groupId: group.id, pinned: false } : t));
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
  const moving = tabs.filter((t) => ids.has(t.id)).map((t) => ({ ...t, groupId, pinned: false }));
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
    if (outside) activateTab(outside.id);
    else showPlace();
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

/** Clicking a group folds it or opens it, and it's the one the keys are for until you click something else. */
export function pickGroup(id: string, fold = true) {
  if (fold) toggleGroupCollapsed(id);
  useTabs.setState({ pickedGroup: id, selected: [], closeAsked: null });
}
// Going to a tab or a page is something else.
useTabs.subscribe((s, was) => {
  if (s.pickedGroup && s.pickedGroup === was.pickedGroup && spotOf(s) !== spotOf(was)) useTabs.setState({ pickedGroup: null });
});

/** The group and its tabs, with a way back: it can be a lot of them at once. */
export function closeGroup(id: string) {
  const { tabs, groups, order, active } = useTabs.getState();
  const group = groups.find((g) => g.id === id);
  if (!group) return;
  const count = tabs.filter((t) => t.groupId === id).length;
  deleteGroup(id);
  useTabs.setState({ pickedGroup: null });
  if (!count) return;
  const closed = useTabs.getState();
  ui.toast(`Closed ${group.name ? `“${group.name}”` : 'the group'} and its ${count === 1 ? 'tab' : `${count} tabs`}`, {
    label: 'Undo',
    brief: true,
    onPress: () => {
      const now = useTabs.getState();
      const back = tabs.filter((t) => t.groupId === id && !now.tabs.some((x) => x.path === t.path));
      const nextGroups = [...now.groups, group];
      // Where it was, as long as nothing else moved.
      const same = now.order.length === closed.order.length && now.order.every((o, i) => sameStrip(o, closed.order[i]!));
      useTabs.setState({ ...normalize([...now.tabs, ...back], nextGroups, same ? order : now.order), groups: nextGroups });
      // You were in one of them, and haven't gone anywhere since.
      if (spotOf(now) === spotOf(closed) && back.some((t) => t.id === active)) activateTab(active);
    },
  });
}

export const newTabInGroup = (groupId: string) => openPalette({ tab: true, groupId });

export function closeTabs(ids: string[]) {
  for (const id of ids) closeTab(id);
}

/** All but these, and the pinned ones. */
export function closeOtherTabs(keep: string[] = []) {
  closeTabs(useTabs.getState().tabs.filter((t) => !t.pinned && !keep.includes(t.id)).map((t) => t.id));
}

/** ⌘-click: pick tabs to group or close together. */
export function toggleTabSelected(id: string) {
  useTabs.setState((s) => {
    // The tab you're on counts as picked once you start ⌘-clicking others.
    const base = s.selected.length ? s.selected : s.active === PLACE ? [] : [s.active];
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
