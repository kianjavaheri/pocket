import { STATUS_COLORS, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { ChevronLeft, ChevronRight, History, Layers, Library, ListTodo, MoreHorizontal, PanelLeft, Plus, Scissors, Trash2, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { CollectionCover } from '@/components/collections';
import { Cover } from '@/components/Cover';
import { IconButton, Text } from '@/components/primitives';
import { isDesktop, isMacDesktop, modKey } from '@/lib/desktop';
import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type SheetAction, ui, useUi } from '@/stores/ui';
import { TOOLS } from '@/components/tools/shared';
import { colors, fonts } from '@/theme';
import { dom, dragRegion, leaveField, noSelect } from './dom';
import {
  activateTab,
  addTabsToGroup,
  closeOtherTabs,
  closeTab,
  closeTabs,
  type ClosingTab,
  createGroup,
  deleteGroup,
  editGroupName,
  GROUP_COLORS,
  isTabPath,
  moveGroup,
  moveTabToStrip,
  newEmptyTab,
  newTabInGroup,
  openingTabs,
  removeFromGroup,
  type StripItem,
  tabBack,
  tabForward,
  type TabGroup,
  toggleGroupCollapsed,
  toggleSidebar,
  toggleTabSelected,
  trackIdOf,
  ungroup,
  updateGroup,
  useTabs,
  type WorkspaceTab,
} from './tabs';
import { useTrackDrag } from './trackDrag';

export const TAB_BAR_HEIGHT = isDesktop ? 46 : 40;
/** Where the macOS traffic lights end (they're placed in tauri.conf.json). */
export const TRAFFIC_LIGHTS_WIDTH = 72;

const SLIDE_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const GROUP_SLIDE_MS = 220;
const TAB_SLIDE_MS = 200;
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
/** Room on each side of the line between two tabs. */
const GAP = 4;
const DIVIDER = '#34343A';
const groupLabel = (g: TabGroup) => g.name || 'Unnamed group';
const stripKey = (item: StripItem) => `${item.kind}:${item.id}`;

/** Orca-style tab strip across the top of the workspace. Doubles as the window drag area. */
export function TabBar({ sidebarOpen }: { sidebarOpen: boolean }) {
  const tabs = useTabs((s) => s.tabs);
  const groups = useTabs((s) => s.groups);
  const order = useTabs((s) => s.order);
  const closing = useTabs((s) => s.closing);
  const active = useTabs((s) => s.active);
  const onTabRoute = useUi((s) => isTabPath(s.path));
  const canGoBack = useTabs((s) => onTabRoute && !!s.tabs.find((t) => t.id === s.active)?.back.length);
  const canGoForward = useTabs((s) => onTabRoute && !!s.tabs.find((t) => t.id === s.active)?.forward.length);
  const drag = useTabDrag();
  const trackDragGroup = useTrackDrag((s) => s.overGroup);
  const trackDragStrip = useTrackDrag((s) => s.overStrip);

  const tabById = new Map(tabs.map((t) => [t.id, t]));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const closable = tabs.length > 1 || tabs[0]?.path !== '/';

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
      <View style={[styles.bar, noSelect]} {...dragRegion}>
        {!sidebarOpen ? (
          <View style={styles.lead} {...dragRegion}>
            {isMacDesktop ? (
              <>
                <View style={{ width: TRAFFIC_LIGHTS_WIDTH - 6 }} {...dragRegion} />
                <Text style={styles.brand} {...dragRegion}>
                  Pocket
                </Text>
              </>
            ) : null}
            <IconButton label={`Show sidebar (${modKey}\\)`} onPress={toggleSidebar}>
              <PanelLeft size={15} color={colors.textDim} strokeWidth={1.8} />
            </IconButton>
          </View>
        ) : null}
        <View style={styles.navArrows}>
          <IconButton label={`Back (${modKey}[)`} onPress={tabBack} size={26}>
            <ChevronLeft size={16} color={canGoBack ? colors.textDim : colors.textFaint} strokeWidth={2} style={{ opacity: canGoBack ? 1 : 0.45 }} />
          </IconButton>
          <IconButton label={`Forward (${modKey}])`} onPress={tabForward} size={26}>
            <ChevronRight size={16} color={canGoForward ? colors.textDim : colors.textFaint} strokeWidth={2} style={{ opacity: canGoForward ? 1 : 0.45 }} />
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
                      active={!entry.exiting && onTabRoute && entry.tab.id === active}
                      closable={closable && !entry.exiting}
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
                              active={!exiting && onTabRoute && t.id === active}
                              closable={closable && !exiting}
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
        <IconButton label="Tab options" onPress={openStripMenu} size={28}>
          <MoreHorizontal size={16} color={colors.textDim} strokeWidth={2} />
        </IconButton>
      </View>
      {drag.pos && draggedTab ? <PickedTabGhost tab={draggedTab} x={drag.pos.x} y={drag.pos.y} /> : null}
      {drag.pos && draggedGroup ? <PickedGroupGhost group={draggedGroup} count={draggedGroupCount} x={drag.pos.x} y={drag.pos.y} /> : null}
      <TrackDragGhost />
    </>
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
    <View pointerEvents="none" style={[styles.tab, styles.tabActive, styles.pickedGhost, noSelect, { left: x, top: y }]}>
      {icon}
      <Text numberOfLines={1} style={[styles.label, { color: colors.text }]}>
        {title}
      </Text>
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

function openStripMenu() {
  const { selected, tabs, active } = useTabs.getState();
  const many = selected.length > 1;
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
      ...(tabs.length > 1
        ? [
            {
              label: 'Close other tabs',
              separatorBefore: true,
              onPress: () => closeOtherTabs([active]),
            },
            {
              label: 'Close all tabs',
              onPress: () => closeTabs(tabs.map((t) => t.id)),
            },
          ]
        : []),
    ],
  });
}

/** ⌘G: group the ⌘-clicked tabs, or start an empty group to fill later. */
export function groupShortcut() {
  const { selected } = useTabs.getState();
  createGroup(selected.length > 1 ? selected : []);
}

function openTabMenu(tab: WorkspaceTab) {
  const { selected, groups, tabs } = useTabs.getState();
  const ids = selected.length > 1 && selected.includes(tab.id) ? selected : [tab.id];
  const n = ids.length;
  const inGroup = tabs.some((t) => ids.includes(t.id) && t.groupId);
  const actions: SheetAction[] = [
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
      onPress: () => closeTabs(ids),
    },
    ...(tabs.length > n ? [{ label: 'Close other tabs', onPress: () => closeOtherTabs(ids) }] : []),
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
  const [hover, setHover] = useState(false);
  if (editing) return <GroupNameField group={group} />;
  const title = group.collapsed ? `${groupLabel(group)} · ${count} ${count === 1 ? 'tab' : 'tabs'} (click to show)` : groupLabel(group);
  const emptyPill = !group.name && !(group.collapsed && count);
  return (
    <View
      {...dom({
        // Instant toggle (0ms delay), just like Chrome; right-click for rename & colours.
        onClick: () => {
          if (drag.justDropped()) return;
          toggleGroupCollapsed(group.id);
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
        title,
      })}
      style={[
        styles.chip,
        noSelect,
        { backgroundColor: group.color, opacity: hover ? 0.9 : 1 },
        { outlineStyle: 'none' } as object,
        emptyPill && { paddingHorizontal: 0, width: 30 },
        drop && { transform: [{ scale: 1.05 }], boxShadow: `0 0 0 2px ${colors.bg}, 0 0 0 4px ${group.color}` },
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
    if (save) updateGroup(group.id, { name: name.trim() });
    editGroupName(null);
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
  const playing = usePlayer((s) => !!trackId && s.playing && s.queue[s.index]?.trackId === trackId);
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
          onAuxClick: (e: MouseEvent) => e.button === 1 && closeTab(tab.id),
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
          !closable && { paddingRight: 10 },
          active ? styles.tabActive : picked ? styles.tabPicked : hover ? { backgroundColor: colors.hover } : null,
          isDragging && { opacity: 0.35 },
        ]}>
        {icon}
        <Text numberOfLines={1} style={[styles.label, noSelect, { color: active || picked ? colors.text : colors.textDim }]}>
          {title}
        </Text>
        {/* On every tab, only fainter: hidden, it would leave a gap before the line that follows. */}
        {playing ? <View style={styles.dot} /> : null}
        {closable ? (
          <IconButton label={`Close ${title}`} size={18} onPress={() => closeTab(tab.id)}>
            <X size={11} color={hover || active ? colors.textDim : colors.textFaint} strokeWidth={2.2} />
          </IconButton>
        ) : null}
      </View>
      {dropAfter ? <View style={[styles.insertBar, { backgroundColor: dropAfter, marginLeft: 2, marginRight: 0 }]} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------- dragging tabs & groups

type DragPayload = { kind: 'tab'; id: string } | { kind: 'group'; id: string };
type DragTarget = { kind: 'group-add'; groupId: string; beforeTabId: string | null } | { kind: 'strip'; before: StripItem | null };

interface TabDrag {
  dragging: DragPayload | null;
  pos: { x: number; y: number } | null;
  over: DragTarget | null;
  startTab(e: PointerEvent, tabId: string): void;
  startGroup(e: PointerEvent, groupId: string): void;
  /** True once, right after a drag ends, so the click that ends it doesn't also switch/toggle. */
  justDropped(): boolean;
}

/** Pick up and drag a tab or group freely; drop on a group/tab to place it, or anywhere else to cancel. */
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
    const nextInOrder = (item: StripItem): StripItem | null => {
      const { order } = useTabs.getState();
      const idx = order.findIndex((o) => o.kind === item.kind && o.id === item.id);
      return idx >= 0 ? (order[idx + 1] ?? null) : null;
    };

    const resolveTarget = (payload: DragPayload, x: number, y: number): DragTarget | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) return null;
      const { tabs } = useTabs.getState();

      if (payload.kind === 'group') {
        const gRun = el.closest<HTMLElement>('[data-group-run]');
        if (gRun) {
          const gid = gRun.dataset.groupRun!;
          if (gid === payload.id) return null;
          const r = gRun.getBoundingClientRect();
          const item: StripItem = { kind: 'group', id: gid };
          return { kind: 'strip', before: x < r.left + r.width / 2 ? item : nextInOrder(item) };
        }
        const tEl = el.closest<HTMLElement>('[data-tab-id]');
        if (tEl) {
          const t = tabs.find((x2) => x2.id === tEl.dataset.tabId);
          if (t && !t.groupId) {
            const r = tEl.getBoundingClientRect();
            const item: StripItem = { kind: 'tab', id: t.id };
            return { kind: 'strip', before: x < r.left + r.width / 2 ? item : nextInOrder(item) };
          }
        }
        return el.closest('[data-tab-strip]') ? { kind: 'strip', before: null } : null;
      }

      // Dragging a tab:
      const chip = el.closest<HTMLElement>('[data-group-id]');
      if (chip) {
        const gid = chip.dataset.groupId!;
        const firstInGroup = tabs.find((t) => t.groupId === gid && t.id !== payload.id);
        return { kind: 'group-add', groupId: gid, beforeTabId: firstInGroup?.id ?? null };
      }

      const tEl = el.closest<HTMLElement>('[data-tab-id]');
      if (tEl) {
        const id = tEl.dataset.tabId!;
        const t = tabs.find((x2) => x2.id === id);
        if (!t) return null;
        const r = tEl.getBoundingClientRect();
        const rightHalf = x >= r.left + r.width / 2;
        if (t.groupId) {
          const members = tabs.filter((m) => m.groupId === t.groupId);
          const idx = members.findIndex((m) => m.id === t.id);
          const beforeTabId = rightHalf ? (members[idx + 1]?.id ?? null) : t.id;
          return { kind: 'group-add', groupId: t.groupId, beforeTabId };
        }
        const item: StripItem = { kind: 'tab', id: t.id };
        return { kind: 'strip', before: rightHalf ? nextInOrder(item) : item };
      }

      // Dropped on the strip itself (e.g. just after the last item) places it at the end; outside does nothing.
      return el.closest('[data-tab-strip]') ? { kind: 'strip', before: null } : null;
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
    };

    const end = (commit: boolean) => {
      const { dragging: activeDrag, over: to } = state.current;
      pending.current = null;
      if (!activeDrag) return;
      dropped.current = true;
      setTimeout(() => (dropped.current = false), 0);
      setDragging(null);
      setPos(null);
      setOver(null);
      document.body.style.setProperty('user-select', '');
      document.body.style.setProperty('-webkit-user-select', '');
      document.body.style.setProperty('cursor', '');
      if (!commit || !to) return;
      if (activeDrag.kind === 'group') {
        if (to.kind === 'strip') moveGroup(activeDrag.id, to.before);
        return;
      }
      if (to.kind === 'group-add') addTabsToGroup([activeDrag.id], to.groupId, to.beforeTabId);
      else moveTabToStrip(activeDrag.id, to.before);
    };

    const up = () => end(true);
    const cancel = () => end(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && state.current.dragging) end(false);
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

const tabIc = (Icon: typeof Library) => <Icon size={13} color={colors.textDim} strokeWidth={1.9} />;
const tabDot = (color: string) => (
  <View
    style={{
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: color,
      marginHorizontal: 2,
    }}
  />
);

/** Icon and title for whatever page a tab shows. */
function useTabLabel(path: string): { icon: ReactNode; title: string } {
  const trackId = trackIdOf(path);
  const seg = path.split('/')[2] ?? '';
  const track = useLibrary((s) => findTrack(s, trackId));
  const tag = useLibrary((s) => (path.startsWith('/tag/') ? s.tags.find((t) => t.id === seg) : undefined));
  const collection = useLibrary((s) => (path.startsWith('/collections/') ? s.collections.find((c) => c.id === seg) : undefined));
  if (trackId)
    return {
      icon: track ? <Cover title={track.title} url={track.coverUrl} size={16} radius={4} /> : null,
      title: track?.title ?? 'Track',
    };
  if (collection)
    return {
      icon: <CollectionCover collection={collection} size={16} />,
      title: collection.name,
    };
  if (tag) return { icon: tabDot(tag.color), title: tag.name };
  if (path.startsWith('/status/')) {
    const s = TRACK_STATUSES.find((x) => x.id === seg);
    return {
      icon: tabDot(STATUS_COLORS[seg as TrackStatus] ?? colors.textFaint),
      title: s?.label ?? 'Status',
    };
  }
  if (path === '/todo') return { icon: tabIc(ListTodo), title: 'To-do' };
  if (path === '/recent') return { icon: tabIc(History), title: 'Recently played' };
  if (path === '/review') return { icon: tabIc(Layers), title: 'Unsorted' };
  if (path === '/deleted') return { icon: tabIc(Trash2), title: 'Recently deleted' };
  if (path.startsWith('/tools')) return { icon: tabIc(Scissors), title: TOOLS.find((t) => t.path === path)?.title ?? 'Tools' };
  if (path === '/collections') return { icon: tabIc(Layers), title: 'Collections' };
  return { icon: tabIc(Library), title: 'Library' };
}

const styles = StyleSheet.create({
  // Hairline separating the tab strip from the workspace below (same as the sidebar divider).
  bar: {
    height: TAB_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    gap: 4,
    paddingTop: isDesktop && !isMacDesktop ? 4 : 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  brand: { fontFamily: fonts.medium, fontSize: 11.5, letterSpacing: 0, color: colors.text, paddingLeft: 6, paddingRight: 4, cursor: 'default' as 'auto' },
  lead: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 4 },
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  tabActive: { backgroundColor: colors.surface, borderColor: '#2A2A2F' },
  tabPicked: { backgroundColor: colors.surfaceHigh, borderColor: '#3A3A40' },
  // Takes the spare room, so the close button always sits at the tab's right edge.
  label: { flexGrow: 1, flexShrink: 1, fontFamily: fonts.medium, fontSize: 12.5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#9FD8A4' },
  divider: { width: 1, height: 16, marginRight: GAP },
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
    backgroundColor: '#232328',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#3E3E46',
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
