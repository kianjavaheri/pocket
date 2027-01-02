import { ChevronLeft, ChevronRight, EyeOff, Layers, MoreHorizontal, PanelLeft, Pin, PinOff, Plus, UserRound, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { IconButton, Text } from '@/components/primitives';
import { nameOf } from '@/components/producers';
import { isDesktop, isMacDesktop, modKey, shiftKeys } from '@/lib/desktop';
import { findTrack, trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type SheetAction, ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { closeOneTab } from './lastInGroup';
import { dom, dragRegion, leaveField, noSelect } from './dom';
import {
  activateTab,
  addTabsToGroup,
  canGoBack,
  canGoForward,
  closeOtherTabs,
  closeTabs,
  type ClosingTab,
  createGroup,
  deleteGroup,
  editGroupName,
  GROUP_COLORS,
  moveGroup,
  moveTabToStrip,
  newEmptyTab,
  newTabInGroup,
  openingTabs,
  personOf,
  pinTabs,
  removeFromGroup,
  type StripItem,
  tabBack,
  tabForward,
  type TabGroup,
  pickGroup,
  toggleGroupCollapsed,
  toggleSidebar,
  toggleTabBar,
  toggleTabSelected,
  trackIdOf,
  ungroup,
  updateGroup,
  useTabs,
  type WorkspaceTab,
} from './tabs';
import { type DropTarget, dropTarget, type StripSpan } from './tabDrop';
import { useTrackDrag } from './trackDrag';

export const TAB_BAR_HEIGHT = isDesktop ? 46 : 40;
/** The sidebar folded up (SidebarRail.tsx). */
export const RAIL_W = 60;
/** The sidebar's button: next to the window's own buttons on a Mac (tauri.conf.json places those), else in the middle of the rail. */
const TOGGLE = 28;
const TOGGLE_X = isMacDesktop ? 83 : (RAIL_W - TOGGLE) / 2;
export const TOGGLE_END = TOGGLE_X + TOGGLE;
/** Windows has its title bar right above. */
const TOP_PAD = isDesktop && !isMacDesktop ? 4 : 0;

const SLIDE_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
export const tabBarKeys = shiftKeys('B');
const GROUP_SLIDE_MS = 220;
const TAB_SLIDE_MS = 200;
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
/** Room on each side of the line between two tabs. */
const GAP = 4;
const DIVIDER = '#2A2A30';
const groupLabel = (g: TabGroup) => g.name || 'Unnamed group';
const stripKey = (item: StripItem) => `${item.kind}:${item.id}`;

/** The songs (and people) you have open, across the top of the workspace. Doubles as the window drag area. */
export function TabBar({ sidebarOpen }: { sidebarOpen: boolean }) {
  const tabs = useTabs((s) => s.tabs);
  const groups = useTabs((s) => s.groups);
  const order = useTabs((s) => s.order);
  const closing = useTabs((s) => s.closing);
  const active = useTabs((s) => s.active);
  const back = useTabs(canGoBack);
  const forward = useTabs(canGoForward);
  const drag = useTabDrag();
  const trackDragGroup = useTrackDrag((s) => s.overGroup);
  const trackDragStrip = useTrackDrag((s) => s.overStrip);

  const tabById = new Map(tabs.map((t) => [t.id, t]));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  // Also while the listening screen is up. Afterwards it's back, unless it was hidden before.
  const listening = useTabs((s) => s.listening);
  const hidden = useTabs((s) => s.tabsHidden) || listening;
  // With the queue closed the bar goes on over its strip, to the corner of the window.
  const toCorner = !useTabs((s) => s.queueOpen);
  /** On a Mac the window's own buttons are here while the sidebar is folded up: the bar stays then, only without tabs. */
  const stays = isMacDesktop && !sidebarOpen && !listening;

  // The tab you're on is always in view, also when there are more than fit.
  useEffect(() => {
    if (hidden) return;
    const later = setTimeout(() => {
      const box = document.querySelector('[data-tab-strip]')?.firstElementChild;
      const tab = box?.querySelector(`[data-tab-id="${CSS.escape(active)}"]`)?.getBoundingClientRect();
      if (!box || !tab) return;
      const { left, right } = box.getBoundingClientRect();
      const by = tab.left < left ? tab.left - left - 10 : tab.right > right ? tab.right - right + 10 : 0;
      if (by) box.scrollBy({ left: by, behavior: 'smooth' });
    }, TAB_SLIDE_MS + 60);
    return () => clearTimeout(later);
  }, [active, hidden]);

  // Build top-level strip items in `order`, weaving in any loose closing tabs at their former spot.
  const looseClosing = closing.filter((c) => !c.groupId);
  const renderedStrip: ({ kind: 'tab'; tab: WorkspaceTab; exiting: boolean } | { kind: 'group'; group: TabGroup; tabs: { tab: WorkspaceTab; exiting: boolean }[] })[] = [];
  const usedClosing = new Set<string>();

  const pushLooseClosingBefore = (item: StripItem | null) => {
    const key = item ? stripKey(item) : null;
    for (const c of looseClosing) {
      if (usedClosing.has(c.tab.id)) continue;
      const ck = c.beforeStrip ? stripKey(c.beforeStrip) : null;
      if (ck === key) {
        usedClosing.add(c.tab.id);
        renderedStrip.push({ kind: 'tab', tab: c.tab, exiting: true });
      }
    }
  };

  for (const item of order) {
    pushLooseClosingBefore(item);
    if (item.kind === 'tab') {
      const t = tabById.get(item.id);
      if (t) renderedStrip.push({ kind: 'tab', tab: t, exiting: false });
    } else {
      const g = groupById.get(item.id);
      if (!g) continue;
      const live = tabs.filter((t) => t.groupId === g.id);
      const gClosing = closing.filter((c) => c.groupId === g.id);
      const merged = weaveGroupTabs(live, gClosing);
      renderedStrip.push({ kind: 'group', group: g, tabs: merged });
    }
  }
  pushLooseClosingBefore(null);
  for (const c of looseClosing) {
    if (!usedClosing.has(c.tab.id)) renderedStrip.push({ kind: 'tab', tab: c.tab, exiting: true });
  }

  const dropAtStripEnd = (drag.over?.kind === 'strip' && drag.over.before === null) || trackDragStrip;
  const draggedTab = drag.dragging?.kind === 'tab' ? tabById.get(drag.dragging.id) : undefined;
  const draggedGroup = drag.dragging?.kind === 'group' ? groupById.get(drag.dragging.id) : undefined;
  const draggedGroupCount = draggedGroup ? tabs.filter((t) => t.groupId === draggedGroup.id).length : 0;

  return (
    <>
      <View {...dom({ dataSet: { tabBar: '' }, 'aria-hidden': hidden && !stays })} style={[styles.shade, toCorner && { marginRight: -RAIL_W }, hidden && !stays && (styles.away as object), listening && (styles.atOnce as object)]}>
        <View style={[styles.bar, noSelect]} {...dragRegion}>
          {/* The window's own buttons and the sidebar's are wider than the rail under them. */}
          {isMacDesktop && !sidebarOpen ? <View style={{ width: TOGGLE_END - RAIL_W - 4 }} {...dragRegion} /> : null}
          <View {...dragRegion} style={[styles.tabs, hidden && stays && ({ visibility: 'hidden' } as object)]}>
            <View style={styles.navArrows}>
              <IconButton label={`Back (${modKey}[)`} onPress={tabBack} size={26}>
                <ChevronLeft size={16} color={back ? colors.textDim : colors.textFaint} strokeWidth={2} style={{ opacity: back ? 1 : 0.45 }} />
              </IconButton>
              <IconButton label={`Forward (${modKey}])`} onPress={tabForward} size={26}>
                <ChevronRight size={16} color={forward ? colors.textDim : colors.textFaint} strokeWidth={2} style={{ opacity: forward ? 1 : 0.45 }} />
              </IconButton>
            </View>
            <View {...dom({ dataSet: { tabStrip: '' } })} style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center' }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={styles.strip}>
                {renderedStrip.map((entry, i) => {
                  if (entry.kind === 'tab') {
                    const prev = renderedStrip[i - 1];
                    // A closed group ends in its coloured chip, which needs no line after it.
                    const line = prev?.kind === 'tab' || (!!prev?.tabs.length && !prev.group.collapsed);
                    const dropBefore = !entry.exiting && drag.over?.kind === 'strip' && drag.over.before?.kind === 'tab' && drag.over.before.id === entry.tab.id;
                    return (
                      <AnimatedTab key={entry.tab.id} tabId={entry.tab.id} exiting={entry.exiting} gap={GAP}>
                        <Tab
                          tab={entry.tab}
                          divider={prev ? (line ? 'line' : 'space') : null}
                          active={!entry.exiting && entry.tab.id === active}
                          closable={!entry.exiting}
                          drag={drag}
                          dropBefore={dropBefore ? colors.text : null}
                          dropAfter={null}
                        />
                      </AnimatedTab>
                    );
                  }
                  const { group, tabs: groupTabs } = entry;
                  const liveCount = groupTabs.filter((x) => !x.exiting).length;
                  const dropIntoGroup = (drag.over?.kind === 'group-add' && drag.over.groupId === group.id) || trackDragGroup === group.id;
                  const dropBeforeGroup = drag.over?.kind === 'strip' && drag.over.before?.kind === 'group' && drag.over.before.id === group.id;
                  const dropAtGroupEnd = drag.over?.kind === 'group-add' && drag.over.groupId === group.id && drag.over.beforeTabId === null;
                  const draggingGroup = drag.dragging?.kind === 'group' && drag.dragging.id === group.id;

                  return (
                    <View key={group.id} {...dom({ dataSet: { groupRun: group.id } })} style={[styles.groupRun, draggingGroup && { opacity: 0.35 }]}>
                      {dropBeforeGroup ? <View style={[styles.insertBar, { backgroundColor: colors.text }]} /> : null}
                      <GroupChip group={group} count={liveCount} drop={dropIntoGroup} drag={drag} />
                      {groupTabs.length ? (
                        <GroupTabs collapsed={group.collapsed}>
                          {groupTabs.map(({ tab: t, exiting }, idx) => {
                            const isLastLive = !exiting && groupTabs.slice(idx + 1).every((x) => x.exiting);
                            const dropBeforeTab =
                              !exiting && drag.over?.kind === 'group-add' && drag.over.groupId === group.id && drag.over.beforeTabId === t.id;
                            const dropAfterTab = isLastLive && dropAtGroupEnd;
                            return (
                              <AnimatedTab key={t.id} tabId={t.id} exiting={exiting} gap={GAP}>
                                <Tab
                                  tab={t}
                                  divider={idx ? 'line' : null}
                                  active={!exiting && t.id === active}
                                  closable={!exiting}
                                  drag={drag}
                                  dropBefore={dropBeforeTab ? group.color : null}
                                  dropAfter={dropAfterTab ? group.color : null}
                                />
                              </AnimatedTab>
                            );
                          })}
                        </GroupTabs>
                      ) : null}
                      {/* Chrome-style line under the group's chip and tabs. */}
                      <View pointerEvents="none" style={[styles.groupLine, { backgroundColor: group.color }]} />
                    </View>
                  );
                })}
                {dropAtStripEnd ? <View style={[styles.insertBar, { backgroundColor: colors.text }]} /> : null}
              </ScrollView>
            </View>
            <IconButton label={`New tab (${modKey}T)`} onPress={newEmptyTab} size={26}>
              <Plus size={14} color={colors.textDim} strokeWidth={2} />
            </IconButton>
            <View style={{ flex: 1, alignSelf: 'stretch' }} {...dragRegion} />
            <TabOptions />
          </View>
        </View>
      </View>
      {drag.pos && draggedTab ? <PickedTabGhost tab={draggedTab} x={drag.pos.x} y={drag.pos.y} /> : null}
      {drag.pos && draggedGroup ? <PickedGroupGhost group={draggedGroup} count={draggedGroupCount} x={drag.pos.x} y={drag.pos.y} /> : null}
      <TrackDragGhost />
    </>
  );
}

/** Opens and folds up the sidebar. Over everything, so it's in the same place whatever is under it. */
export function SidebarButton({ open }: { open: boolean }) {
  return (
    <View style={styles.sidebarButton}>
      <IconButton label={`${open ? 'Fold up' : 'Open'} the sidebar (${modKey}B)`} size={TOGGLE} onPress={() => toggleSidebar(open)}>
        <PanelLeft size={16} color={colors.textDim} strokeWidth={1.8} />
      </IconButton>
    </View>
  );
}

function weaveGroupTabs(live: WorkspaceTab[], closing: ClosingTab[]): { tab: WorkspaceTab; exiting: boolean }[] {
  const out: { tab: WorkspaceTab; exiting: boolean }[] = [];
  const used = new Set<string>();
  const pushBefore = (id: string | null) => {
    for (const c of closing) {
      if (used.has(c.tab.id)) continue;
      if (c.beforeTabId === id) {
        used.add(c.tab.id);
        out.push({ tab: c.tab, exiting: true });
      }
    }
  };
  for (const t of live) {
    pushBefore(t.id);
    out.push({ tab: t, exiting: false });
  }
  pushBefore(null);
  for (const c of closing) if (!used.has(c.tab.id)) out.push({ tab: c.tab, exiting: true });
  return out;
}

// ---------------------------------------------------------------- animations

/**
 * Smooth Chrome-style horizontal slide for expanding AND collapsing a group's tabs.
 * Uses double-rAF so WebKit/WKWebView commits the starting width before starting the CSS transition
 * (otherwise closing a group snaps shut in a single frame).
 */
function GroupTabs({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const outerRef = useRef<React.ComponentRef<typeof View>>(null);
  const innerRef = useRef<React.ComponentRef<typeof View>>(null);
  const prevCollapsed = useRef<boolean | null>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current as unknown as HTMLElement | null;
    const inner = innerRef.current as unknown as HTMLElement | null;
    if (!outer || !inner) return;

    // Initial mount: snap to resting state without playing an animation.
    if (prevCollapsed.current === null) {
      prevCollapsed.current = collapsed;
      outer.style.transition = 'none';
      outer.style.width = collapsed ? '0px' : 'auto';
      outer.style.opacity = collapsed ? '0' : '1';
      outer.style.pointerEvents = collapsed ? 'none' : '';
      return;
    }

    if (prevCollapsed.current === collapsed) return;
    prevCollapsed.current = collapsed;

    const currentW = outer.getBoundingClientRect().width;
    const fullW = inner.scrollWidth;
    let raf1 = 0;
    let raf2 = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    if (collapsed) {
      // Pin current pixel width first, paint one frame, then smoothly slide shut to 0.
      outer.style.transition = 'none';
      outer.style.width = `${currentW}px`;
      outer.style.opacity = '1';
      outer.style.pointerEvents = 'none';
      void outer.getBoundingClientRect();
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          outer.style.transition = `width ${GROUP_SLIDE_MS}ms ${SLIDE_EASE}, opacity ${GROUP_SLIDE_MS - 30}ms ease-out`;
          outer.style.width = '0px';
          outer.style.opacity = '0';
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    // Expanding: mirror the exact same curve and duration from currentW -> fullW, then auto.
    outer.style.transition = 'none';
    outer.style.width = `${currentW}px`;
    outer.style.opacity = currentW > 0 ? '1' : '0';
    outer.style.pointerEvents = '';
    void outer.getBoundingClientRect();

    const finishOpen = () => {
      outer.style.transition = 'none';
      outer.style.width = 'auto';
    };

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        outer.style.transition = `width ${GROUP_SLIDE_MS}ms ${SLIDE_EASE}, opacity ${GROUP_SLIDE_MS - 30}ms ease-out`;
        outer.style.width = `${fullW}px`;
        outer.style.opacity = '1';
        outer.addEventListener('transitionend', finishOpen, { once: true });
        timer = setTimeout(finishOpen, GROUP_SLIDE_MS + 40);
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (timer) clearTimeout(timer);
      outer.removeEventListener('transitionend', finishOpen);
    };
  }, [collapsed]);

  return (
    <View ref={outerRef} style={styles.groupTabsOuter}>
      <View ref={innerRef} style={styles.groupTabsInner}>
        {children}
      </View>
    </View>
  );
}

/** Smooth Chrome-style horizontal slide when an individual tab opens or closes. */
function AnimatedTab({ tabId, exiting, gap, children }: { tabId: string; exiting: boolean; gap: number; children: ReactNode }) {
  const outerRef = useRef<React.ComponentRef<typeof View>>(null);
  const innerRef = useRef<React.ComponentRef<typeof View>>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current as unknown as HTMLElement | null;
    const inner = innerRef.current as unknown as HTMLElement | null;
    if (!outer || !inner) return;

    let raf1 = 0;
    let raf2 = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    if (exiting) {
      const w = outer.getBoundingClientRect().width || inner.scrollWidth;
      outer.style.transition = 'none';
      outer.style.width = `${w}px`;
      outer.style.opacity = '1';
      outer.style.pointerEvents = 'none';
      void outer.getBoundingClientRect();
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          outer.style.transition = `width ${TAB_SLIDE_MS}ms ${SLIDE_EASE}, opacity ${TAB_SLIDE_MS - 40}ms ease-out, margin-left ${TAB_SLIDE_MS}ms ${SLIDE_EASE}`;
          outer.style.width = '0px';
          outer.style.opacity = '0';
          outer.style.marginLeft = `-${gap}px`;
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    if (!openingTabs.has(tabId)) return;
    openingTabs.delete(tabId);
    const w = inner.scrollWidth;
    outer.style.transition = 'none';
    outer.style.width = '0px';
    outer.style.opacity = '0';
    void outer.getBoundingClientRect();

    const finishOpen = () => {
      outer.style.transition = 'none';
      outer.style.width = 'auto';
    };

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        outer.style.transition = `width ${TAB_SLIDE_MS}ms ${SLIDE_EASE}, opacity ${TAB_SLIDE_MS - 40}ms ease-out`;
        outer.style.width = `${w}px`;
        outer.style.opacity = '1';
        outer.addEventListener('transitionend', finishOpen, { once: true });
        timer = setTimeout(finishOpen, TAB_SLIDE_MS + 40);
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (timer) clearTimeout(timer);
      outer.removeEventListener('transitionend', finishOpen);
    };
  }, [tabId, exiting, gap]);

  return (
    <View ref={outerRef} style={styles.tabAnimOuter}>
      <View ref={innerRef} style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
        {children}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- drag ghosts

/** Floating copy of the tab you picked up, following the pointer freely. */
function PickedTabGhost({ tab, x, y }: { tab: WorkspaceTab; x: number; y: number }) {
  const { icon, title } = useTabLabel(tab.path);
  return (
    <View pointerEvents="none" style={[styles.tab, tab.pinned && styles.tabPinned, styles.tabActive, styles.pickedGhost, noSelect, { left: x, top: y }]}>
      {icon}
      {tab.pinned ? <Pin size={11} color={colors.textDim} strokeWidth={2.2} /> : null}
      {tab.pinned ? null : (
        <Text numberOfLines={1} style={[styles.label, { color: colors.text }]}>
          {title}
        </Text>
      )}
    </View>
  );
}

/** Floating copy of the group chip you picked up, following the pointer freely. */
function PickedGroupGhost({ group, count, x, y }: { group: TabGroup; count: number; x: number; y: number }) {
  const emptyPill = !group.name && !count;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.chip,
        styles.pickedGhost,
        noSelect,
        { backgroundColor: group.color, left: x, top: y },
        emptyPill && { paddingHorizontal: 0, width: 30 },
      ]}>
      {group.name ? (
        <Text numberOfLines={1} style={styles.chipText}>
          {group.name}
        </Text>
      ) : null}
      {count ? <Text style={[styles.chipText, { opacity: 0.6 }]}>{group.name ? ` ${count}` : count}</Text> : null}
    </View>
  );
}

function TrackDragGhost() {
  const track = useTrackDrag((s) => s.track);
  const x = useTrackDrag((s) => s.x);
  const y = useTrackDrag((s) => s.y);
  const overGroupId = useTrackDrag((s) => s.overGroup);
  const overGroup = useTabs((s) => (overGroupId ? s.groups.find((g) => g.id === overGroupId) : undefined));
  if (!track) return null;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.dragGhost,
        noSelect,
        { left: x, top: y, transform: [{ translateX: '-50%' }, { translateY: '-50%' }] } as object,
      ]}>
      <Cover title={track.title} url={track.coverUrl} size={18} radius={4} />
      <Text numberOfLines={1} style={styles.dragGhostTitle}>
        {track.title}
      </Text>
      {overGroup ? (
        <View style={[styles.dragGhostBadge, { backgroundColor: overGroup.color }]}>
          <Text numberOfLines={1} style={styles.dragGhostBadgeText}>
            + {groupLabel(overGroup)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- menus

const TabOptions = () => (
  <IconButton label="Tab options" onPress={openStripMenu} size={28}>
    <MoreHorizontal size={16} color={colors.textDim} strokeWidth={2} />
  </IconButton>
);

function openStripMenu() {
  const { selected, tabs, active } = useTabs.getState();
  const many = selected.length > 1;
  const loose = tabs.filter((t) => !t.pinned).length;
  ui.actions({
    actions: [
      many
        ? {
            label: `Group ${selected.length} tabs`,
            icon: <Layers {...ic} />,
            onPress: () => void createGroup(selected),
          }
        : {
            label: `New group (${modKey}G)`,
            icon: <Layers {...ic} />,
            onPress: () => void createGroup(),
          },
      {
        label: `New tab (${modKey}T)`,
        icon: <Plus {...ic} />,
        onPress: newEmptyTab,
      },
      {
        label: `Hide tabs (${tabBarKeys})`,
        icon: <EyeOff {...ic} />,
        onPress: toggleTabBar,
      },
      ...(tabs.some((t) => t.id === active) && loose > 1 ? [{ label: 'Close other tabs', separatorBefore: true, onPress: () => closeOtherTabs([active]) }] : []),
      // (The pinned ones stay.)
      ...(loose ? [{ label: 'Close all tabs', separatorBefore: !tabs.some((t) => t.id === active) || loose < 2, onPress: () => closeOtherTabs() }] : []),
    ],
  });
}

/** ⌘G: group the ⌘-clicked tabs, or start an empty group to fill later. */
export function groupShortcut() {
  // Its name is typed in the bar.
  useTabs.setState({ tabsHidden: false });
  const { selected } = useTabs.getState();
  createGroup(selected.length > 1 ? selected : []);
}

function openTabMenu(tab: WorkspaceTab) {
  const { selected, groups, tabs } = useTabs.getState();
  const ids = selected.length > 1 && selected.includes(tab.id) ? selected : [tab.id];
  const n = ids.length;
  const inGroup = tabs.some((t) => ids.includes(t.id) && t.groupId);
  const pin = !tab.pinned;
  const actions: SheetAction[] = [
    {
      label: `${pin ? 'Pin' : 'Unpin'} ${n > 1 ? `${n} tabs` : 'tab'}`,
      icon: pin ? <Pin {...ic} /> : <PinOff {...ic} />,
      onPress: () => pinTabs(ids, pin),
    },
    {
      label: n > 1 ? `Add ${n} tabs to new group` : 'Add to new group',
      icon: <Layers {...ic} />,
      onPress: () => void createGroup(ids),
    },
    ...groups
      .filter((g) => !ids.every((id) => tabs.find((t) => t.id === id)?.groupId === g.id))
      .map((g) => ({
        label: `Add to ${groupLabel(g)}`,
        icon: <GroupDot color={g.color} />,
        onPress: () => addTabsToGroup(ids, g.id),
      })),
    ...(inGroup ? [{ label: 'Remove from group', onPress: () => removeFromGroup(ids) }] : []),
    {
      label: n > 1 ? `Close ${n} tabs` : 'Close tab',
      icon: <X {...ic} />,
      separatorBefore: true,
      onPress: () => (n > 1 ? closeTabs(ids) : closeOneTab(tab.id)),
    },
    ...(tabs.some((t) => !t.pinned && !ids.includes(t.id)) ? [{ label: 'Close other tabs', onPress: () => closeOtherTabs(ids) }] : []),
  ];
  ui.actions({ actions });
}

const GroupDot = ({ color }: { color: string }) => (
  <View
    style={{
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: color,
      margin: 4,
    }}
  />
);

function openGroupMenu(group: TabGroup) {
  ui.custom({ width: 286, render: () => <GroupMenu id={group.id} /> });
}

/** Right-click on a group: its colour, then what to do with it. */
function GroupMenu({ id }: { id: string }) {
  const group = useTabs((s) => s.groups.find((g) => g.id === id));
  if (!group) return null;
  const run = (fn: () => void) => () => {
    ui.dismiss();
    fn();
  };
  return (
    <View style={{ paddingTop: 6 }}>
      <View style={styles.colors}>
        {GROUP_COLORS.map((c) => {
          const on = c === group.color;
          return (
            <View
              key={c}
              {...dom({
                onClick: () => updateGroup(id, { color: c }),
                role: 'button',
                'aria-label': `Colour ${c}`,
                'aria-pressed': on,
              })}
              style={[styles.swatchRing, on && { borderColor: c }]}>
              <View style={[styles.swatch, { backgroundColor: c }, on && { width: 12, height: 12, borderRadius: 6 }]} />
            </View>
          );
        })}
      </View>
      <View style={styles.menuSep} />
      <MenuRow label="New tab in group" onPress={run(() => newTabInGroup(id))} />
      <MenuRow label="Rename group" onPress={run(() => editGroupName(id))} />
      <MenuRow label={group.collapsed ? 'Expand group' : 'Collapse group'} onPress={run(() => toggleGroupCollapsed(id))} />
      <View style={styles.menuSep} />
      <MenuRow label="Ungroup" onPress={run(() => ungroup(id))} />
      <MenuRow label="Delete group" danger onPress={run(() => deleteGroup(id))} />
    </View>
  );
}

function MenuRow({ label, danger, onPress }: { label: string; danger?: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: onPress,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'menuitem',
      })}
      style={[styles.menuRow, hover && { backgroundColor: colors.surfaceHigh }]}>
      <Text style={{ fontSize: 13, color: danger ? colors.danger : colors.text }}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- group chip

function GroupChip({ group, count, drop, drag }: { group: TabGroup; count: number; drop: boolean; drag: TabDrag }) {
  const editing = useTabs((s) => s.editingGroup === group.id);
  const picked = useTabs((s) => s.pickedGroup === group.id);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!picked) return;
    // Pressing anything else lets go of it.
    const away = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest?.('[data-group-id]')?.getAttribute('data-group-id') !== group.id) useTabs.setState({ pickedGroup: null });
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [picked, group.id]);
  if (editing) return <GroupNameField group={group} />;
  const title = group.collapsed ? `${groupLabel(group)} · ${count} ${count === 1 ? 'tab' : 'tabs'} (click to show)` : groupLabel(group);
  const emptyPill = !group.name && !(group.collapsed && count);
  return (
    <View
      {...dom({
        // Instant toggle (0ms delay), just like Chrome; right-click for rename & colours.
        onClick: (e: MouseEvent) => {
          if (drag.justDropped()) return;
          pickGroup(group.id, !e.metaKey && !e.ctrlKey);
        },
        onPointerDown: (e: PointerEvent) => {
          if (e.button === 0) e.preventDefault();
          leaveField();
          drag.startGroup(e, group.id);
        },
        onContextMenu: (e: MouseEvent) => {
          e.preventDefault();
          openGroupMenu(group);
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        dataSet: { groupId: group.id },
        role: 'button',
        'aria-expanded': !group.collapsed,
        'aria-pressed': picked,
        title,
      })}
      style={[
        styles.chip,
        noSelect,
        { backgroundColor: group.color, opacity: hover ? 0.9 : 1 },
        { outlineStyle: 'none' } as object,
        emptyPill && { paddingHorizontal: 0, width: 30 },
        picked && { boxShadow: `0 0 0 2px ${colors.panel}, 0 0 0 3.5px ${group.color}` },
        drop && { transform: [{ scale: 1.05 }], boxShadow: `0 0 0 2px ${colors.panel}, 0 0 0 4px ${group.color}` },
      ]}>
      {group.name ? (
        <Text numberOfLines={1} style={[styles.chipText, noSelect]}>
          {group.name}
        </Text>
      ) : null}
      {group.collapsed && count ? <Text style={[styles.chipText, noSelect, { opacity: 0.6 }]}>{group.name ? ` ${count}` : count}</Text> : null}
    </View>
  );
}

/** The name, typed right on the chip. Enter or clicking away saves, Escape keeps the old name. */
function GroupNameField({ group }: { group: TabGroup }) {
  const [name, setName] = useState(group.name);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = save ? name.trim() : group.name;
    editGroupName(null);
    // No name and nothing in it: it's as if it was never made.
    if (!next && !useTabs.getState().tabs.some((t) => t.groupId === group.id)) deleteGroup(group.id);
    else if (save) updateGroup(group.id, { name: next });
  };
  return (
    <TextInput
      autoFocus
      selectTextOnFocus
      value={name}
      onChangeText={setName}
      placeholder="Name this group"
      placeholderTextColor={colors.textFaint}
      selectionColor={group.color}
      onBlur={() => finish(true)}
      onSubmitEditing={() => finish(true)}
      onKeyPress={(e) => (e.nativeEvent as unknown as KeyboardEvent).key === 'Escape' && finish(false)}
      maxLength={40}
      style={[
        styles.nameField,
        {
          borderColor: group.color,
          width: Math.max(130, Math.min(220, 24 + name.length * 7.5)),
        },
        { outlineStyle: 'none', userSelect: 'text', WebkitUserSelect: 'text' } as object,
      ]}
    />
  );
}

// ---------------------------------------------------------------- tabs

function Tab({
  tab,
  divider,
  active,
  closable,
  drag,
  dropBefore,
  dropAfter,
}: {
  tab: WorkspaceTab;
  /** The thin line between this tab and the one before it, or just the room for it. */
  divider: 'line' | 'space' | null;
  active: boolean;
  closable: boolean;
  drag: TabDrag;
  dropBefore: string | null;
  dropAfter: string | null;
}) {
  const { icon, title } = useTabLabel(tab.path);
  const trackId = trackIdOf(tab.path);
  const person = personOf(tab.path);
  const playing = usePlayer((s) => {
    if (person !== null) return s.playing && !!s.from && personOf(s.from) === person;
    const now = s.playing && trackId ? s.queue[s.index]?.trackId : undefined;
    // (One of its stems plays on its page too.)
    return !!now && (now === trackId || trackById(now)?.parentId === trackId);
  });
  const picked = useTabs((s) => s.selected.length > 1 && s.selected.includes(tab.id));
  const [hover, setHover] = useState(false);
  const isDragging = drag.dragging?.kind === 'tab' && drag.dragging.id === tab.id;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {divider ? <View style={[styles.divider, divider === 'line' && !dropBefore && { backgroundColor: DIVIDER }]} /> : null}
      {dropBefore ? <View style={[styles.insertBar, { backgroundColor: dropBefore }]} /> : null}
      <View
        {...dom({
          onClick: (e: MouseEvent) => {
            if (drag.justDropped()) return;
            if (e.metaKey || e.ctrlKey) toggleTabSelected(tab.id);
            else activateTab(tab.id);
          },
          onAuxClick: (e: MouseEvent) => e.button === 1 && closeOneTab(tab.id),
          onContextMenu: (e: MouseEvent) => {
            e.preventDefault();
            openTabMenu(tab);
          },
          onPointerDown: (e: PointerEvent) => {
            if (e.button === 0 && !(e.target as HTMLElement).closest('[role="button"]')) e.preventDefault();
            leaveField();
            drag.startTab(e, tab.id);
          },
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          dataSet: { tabId: tab.id },
          role: 'tab',
          'aria-selected': active,
          title,
        })}
        style={[
          styles.tab,
          noSelect,
          tab.pinned && styles.tabPinned,
          active ? styles.tabActive : picked ? styles.tabPicked : hover ? { backgroundColor: colors.hover } : null,
          isDragging && { opacity: 0.35 },
        ]}>
        {icon}
        {tab.pinned ? (
          <>
            {playing ? <View style={[styles.dot, styles.pinnedDot]} /> : null}
            <Pin size={11} color={active ? colors.textDim : colors.textFaint} strokeWidth={2.2} />
          </>
        ) : (
          <>
            <Text numberOfLines={1} style={[styles.label, noSelect, { color: active || picked ? colors.text : colors.textDim }]}>
              {title}
            </Text>
            {playing ? <View style={styles.dot} /> : null}
            {/* On every tab, only fainter: hidden, it would leave a gap before the line that follows. */}
            {closable ? (
              <IconButton label={`Close ${title}`} size={18} onPress={() => closeOneTab(tab.id)}>
                <X size={11} color={hover || active ? colors.textDim : colors.textFaint} strokeWidth={2.2} />
              </IconButton>
            ) : null}
          </>
        )}
      </View>
      {dropAfter ? <View style={[styles.insertBar, { backgroundColor: dropAfter, marginLeft: 2, marginRight: 0 }]} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------- dragging tabs & groups

type DragPayload = { kind: 'tab'; id: string } | { kind: 'group'; id: string };
type DragTarget = DropTarget;

interface TabDrag {
  dragging: DragPayload | null;
  pos: { x: number; y: number } | null;
  over: DragTarget | null;
  startTab(e: PointerEvent, tabId: string): void;
  startGroup(e: PointerEvent, groupId: string): void;
  /** True once, right after a drag ends, so the click that ends it doesn't also switch/toggle. */
  justDropped(): boolean;
}

/** Pick up and drag a tab or group freely; drop it anywhere along the strip, or away from it to cancel. */
function useTabDrag(): TabDrag {
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [over, setOver] = useState<DragTarget | null>(null);
  const pending = useRef<{ payload: DragPayload; x: number; y: number; dx: number; dy: number } | null>(null);
  const dropped = useRef(false);
  const state = useRef({ dragging, over });
  useEffect(() => {
    state.current = { dragging, over };
  });

  useEffect(() => {
    /** How far above or below the strip still counts as on it. */
    const REACH = 36;
    const resolveTarget = (payload: DragPayload, x: number, y: number): DragTarget | null => {
      const strip = document.querySelector<HTMLElement>('[data-tab-strip]');
      const bar = strip?.getBoundingClientRect();
      if (!strip || !bar || y < bar.top - REACH || y > bar.bottom + REACH) return null;
      const span = (el: Element | null | undefined) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right } : null;
      };
      const find = (attr: string, id: string) => strip.querySelector(`[${attr}="${CSS.escape(id)}"]`);
      const { tabs, order } = useTabs.getState();
      const spans = order.flatMap((o): StripSpan[] => {
        if (o.kind === 'tab') {
          const s = span(find('data-tab-id', o.id));
          return s ? [{ kind: 'tab', id: o.id, ...s }] : [];
        }
        const s = span(find('data-group-run', o.id));
        const chip = span(find('data-group-id', o.id));
        if (!s || !chip) return [];
        const members = tabs.filter((t) => t.groupId === o.id);
        const folded = useTabs.getState().groups.find((g) => g.id === o.id)?.collapsed;
        return [
          {
            kind: 'group',
            id: o.id,
            ...s,
            chip,
            firstTabId: members.find((t) => t.id !== payload.id)?.id ?? null,
            tabs: folded ? [] : members.flatMap((t) => { const m = span(find('data-tab-id', t.id)); return m ? [{ id: t.id, ...m }] : []; }),
          },
        ];
      });
      return dropTarget(payload, x, spans);
    };

    /** More tabs than fit: holding one at either end scrolls the strip along. */
    let scrolling = 0;
    const scrollAt = (x: number) => {
      cancelAnimationFrame(scrolling);
      const view = document.querySelector<HTMLElement>('[data-tab-strip]')?.firstElementChild as HTMLElement | null;
      if (!view || view.scrollWidth <= view.clientWidth) return;
      const r = view.getBoundingClientRect();
      const by = x < r.left + 30 ? -8 : x > r.right - 30 ? 8 : 0;
      if (!by) return;
      const go = () => {
        if (!state.current.dragging) return;
        view.scrollLeft += by;
        scrolling = requestAnimationFrame(go);
      };
      scrolling = requestAnimationFrame(go);
    };

    const move = (e: PointerEvent) => {
      const p = pending.current;
      if (!p) return;
      if (!state.current.dragging) {
        if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) < 5) return;
        window.getSelection()?.removeAllRanges();
        setDragging(p.payload);
        document.body.style.setProperty('user-select', 'none');
        document.body.style.setProperty('-webkit-user-select', 'none');
        document.body.style.setProperty('cursor', 'grabbing');
      }
      setPos({ x: e.clientX - p.dx, y: e.clientY - p.dy });
      setOver(resolveTarget(p.payload, e.clientX, e.clientY));
      scrollAt(e.clientX);
    };

    const end = (at: { clientX: number; clientY: number } | null) => {
      const { dragging: activeDrag } = state.current;
      // Where the pointer is now: a quick drop can come before the last move has been drawn.
      const to = activeDrag && at ? resolveTarget(activeDrag, at.clientX, at.clientY) : null;
      pending.current = null;
      cancelAnimationFrame(scrolling);
      if (!activeDrag) return;
      dropped.current = true;
      setTimeout(() => (dropped.current = false), 0);
      setDragging(null);
      setPos(null);
      setOver(null);
      document.body.style.setProperty('user-select', '');
      document.body.style.setProperty('-webkit-user-select', '');
      document.body.style.setProperty('cursor', '');
      if (!to) return;
      if (activeDrag.kind === 'group') {
        if (to.kind === 'strip') moveGroup(activeDrag.id, to.before);
        return;
      }
      if (to.kind === 'group-add') addTabsToGroup([activeDrag.id], to.groupId, to.beforeTabId);
      else moveTabToStrip(activeDrag.id, to.before);
    };

    const up = (e: PointerEvent) => end(e);
    const cancel = () => end(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && state.current.dragging) end(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const begin = (e: PointerEvent, payload: DragPayload) => {
    const el = e.currentTarget as HTMLElement | null;
    const r = el?.getBoundingClientRect();
    pending.current = {
      payload,
      x: e.clientX,
      y: e.clientY,
      dx: r ? e.clientX - r.left : 24,
      dy: r ? e.clientY - r.top : 15,
    };
  };

  return {
    dragging,
    pos,
    over,
    startTab: (e, id) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('[role="button"]')) return;
      begin(e, { kind: 'tab', id });
    },
    startGroup: (e, id) => {
      if (e.button !== 0) return;
      begin(e, { kind: 'group', id });
    },
    justDropped: () => dropped.current,
  };
}

// ---------------------------------------------------------------- labels

/** The cover and name of a tab's song, or who it's about. */
function useTabLabel(path: string): { icon: ReactNode; title: string } {
  const track = useLibrary((s) => findTrack(s, trackIdOf(path)));
  const person = personOf(path);
  const name = useLibrary((s) => (person === null ? '' : nameOf(person, s)));
  if (person !== null) return { icon: <UserRound size={14} color={colors.textDim} strokeWidth={2} />, title: name };
  return { icon: track ? <Cover title={track.title} url={track.coverUrl} size={16} radius={4} /> : null, title: track?.title ?? 'Track' };
}

const styles = StyleSheet.create({
  // Slides shut like the sidebar.
  shade: { height: TAB_BAR_HEIGHT, overflow: 'hidden', transitionProperty: 'height, visibility, margin-right', transitionDuration: '200ms, 200ms, 240ms', transitionTimingFunction: 'ease-out, ease-out, cubic-bezier(.2,.8,.2,1)' } as object,
  away: { height: 0, visibility: 'hidden' } as object,
  // The cover would grow along with it.
  atOnce: { transitionDuration: '0ms' } as object,
  tabs: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 4 },
  // Hairline separating the tab strip from the workspace below (same as the sidebar divider).
  bar: {
    height: TAB_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    gap: 4,
    paddingTop: TOP_PAD,
    // The sidebar's color: together they're one frame around the page.
    backgroundColor: colors.panel,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  sidebarButton: { position: 'absolute', left: TOGGLE_X, top: (TAB_BAR_HEIGHT + TOP_PAD - TOGGLE) / 2 },
  navArrows: { flexDirection: 'row', alignItems: 'center', gap: 0 },
  // Vertical room so a group's underline (below its tabs) isn't clipped by the scroller;
  // small right padding gives a drop spot after the last item while outside the strip cancels.
  strip: { gap: GAP, alignItems: 'center', paddingVertical: 5, paddingRight: 10 },
  tabAnimOuter: {
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
  },
  tab: {
    height: 30,
    minWidth: 64,
    maxWidth: 220,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 10,
    paddingRight: 5,
    borderRadius: 8,
    cursor: 'default' as 'auto',
  },
  tabPinned: { minWidth: 0, gap: 6, paddingLeft: 9, paddingRight: 8 },
  pinnedDot: { position: 'absolute', left: 21, top: 5, boxShadow: `0 0 0 1.5px ${colors.panel}` } as object,
  tabActive: { backgroundColor: '#27272C' },
  tabPicked: { backgroundColor: '#1C1C20' },
  // Takes the spare room, so the close button always sits at the tab's right edge.
  label: { flexGrow: 1, flexShrink: 1, fontFamily: fonts.medium, fontSize: 12.5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#9FD8A4' },
  divider: { width: 2, height: 14, borderRadius: 1, marginRight: GAP },
  insertBar: {
    width: 2,
    height: 22,
    borderRadius: 1,
    marginRight: 3,
  },
  groupRun: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  groupTabsOuter: {
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
  },
  groupTabsInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
    paddingLeft: 5,
    flexShrink: 0,
  },
  groupLine: {
    position: 'absolute',
    left: 4,
    right: 4,
    bottom: -4,
    height: 2,
    borderRadius: 1,
  },
  chip: {
    height: 30,
    borderRadius: 8,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: 160,
    cursor: 'default' as 'auto',
    transitionProperty: 'transform, opacity, box-shadow',
    transitionDuration: '120ms',
  } as object,
  // Same font weight and size as a song tab (`styles.label`) so dark-on-pastel text stays crisp and easy to read.
  chipText: { fontFamily: fonts.medium, fontSize: 12.5, letterSpacing: 0.1, color: '#141416' },
  nameField: {
    height: 30,
    borderRadius: 8,
    borderWidth: 2,
    paddingHorizontal: 9,
    backgroundColor: '#1F1F22',
    color: colors.text,
    fontFamily: fonts.medium,
    fontSize: 12.5,
  },
  pickedGhost: {
    position: 'fixed' as 'absolute',
    zIndex: 2000,
    boxShadow: '0 10px 28px rgba(0,0,0,0.6)',
    transform: [{ scale: 1.03 }],
    opacity: 0.96,
  },
  dragGhost: {
    position: 'fixed' as 'absolute',
    zIndex: 2000,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: '#2E2E34',
    boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
    maxWidth: 260,
  },
  dragGhostTitle: { fontFamily: fonts.medium, fontSize: 12.5, color: colors.text, flexShrink: 1 },
  dragGhostBadge: { borderRadius: 5, paddingHorizontal: 6, height: 18, justifyContent: 'center', maxWidth: 100 },
  dragGhostBadgeText: { fontFamily: fonts.medium, fontSize: 11, color: '#141416' },
  colors: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    paddingHorizontal: 6,
    paddingBottom: 4,
  },
  swatchRing: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'default' as 'auto',
  },
  swatch: { width: 16, height: 16, borderRadius: 8 },
  menuSep: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: '#303036',
    marginVertical: 4,
    marginHorizontal: 4,
  },
  menuRow: {
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 6,
    cursor: 'default' as 'auto',
  },
});
