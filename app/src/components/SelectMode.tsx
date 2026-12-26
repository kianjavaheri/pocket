// iPhone select mode: tick songs in a list, then act on all of them from a bar above the player.
import { Check, CloudDownload, ListPlus, MoreHorizontal, Tag } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { bulkDownload, openBulkMenu, openBulkStatus, openBulkTags } from '@/components/bulk';
import { openAddToCollection } from '@/components/collections';
import { useDownloads } from '@/stores/downloads';
import { colors, fonts } from '@/theme';
import { CHROME_GAP, CHROME_SIDE, useBottomChrome } from './bottomChrome';
import { haptic, Text, Touchable } from './primitives';

export const SELECT_BAR_H = 62;

export function useSelection(visibleIds: string[]) {
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  // Only songs still in the list count (filtered away or deleted ones drop out).
  const ids = useMemo(() => picked.filter((id) => visibleIds.includes(id)), [picked, visibleIds]);
  return {
    selecting,
    picked: ids,
    start: (id?: string) => {
      setSelecting(true);
      setPicked(id ? [id] : []);
    },
    stop: () => {
      setSelecting(false);
      setPicked([]);
    },
    toggle: (id: string) => {
      haptic();
      setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    },
    allPicked: !!visibleIds.length && ids.length === visibleIds.length,
    toggleAll: () => setPicked(ids.length === visibleIds.length ? [] : visibleIds),
  };
}

/** Replaces a screen's title row while selecting. */
export function SelectHeader({ count, allPicked, onToggleAll, onDone }: { count: number; allPicked: boolean; onToggleAll: () => void; onDone: () => void }) {
  return (
    <Animated.View entering={FadeIn.duration(160)} style={styles.header}>
      <Touchable onPress={onToggleAll} hitSlop={10} style={styles.headerBtn}>
        <Text style={styles.headerText}>{allPicked ? 'Deselect all' : 'Select all'}</Text>
      </Touchable>
      <Text style={styles.count}>{count ? `${count} selected` : 'Select songs'}</Text>
      <Touchable onPress={onDone} hitSlop={10} style={[styles.headerBtn, { alignItems: 'flex-end' }]}>
        <Text style={[styles.headerText, { fontFamily: fonts.semibold }]}>Done</Text>
      </Touchable>
    </Animated.View>
  );
}

export interface SelectAction {
  label: string;
  icon: ReactNode;
  onPress: () => void;
  danger?: boolean;
}

/** Floating bar of things to do with the ticked songs, sitting just above the player and tab bar. */
export function SelectActions({ ids, extra = [], onDone }: { ids: string[]; extra?: SelectAction[]; onDone: () => void }) {
  const bottom = useBottomChrome() - 16 + CHROME_GAP;
  const offline = useDownloads((s) => s.supported);
  const ic = { size: 20, color: colors.text, strokeWidth: 1.8 };
  const actions: SelectAction[] = [
    { label: 'Add to', icon: <ListPlus {...ic} />, onPress: () => openAddToCollection(ids) },
    { label: 'Tags', icon: <Tag {...ic} />, onPress: () => openBulkTags(ids) },
    { label: 'Status', icon: <View style={styles.statusIcon} />, onPress: () => openBulkStatus(ids) },
    ...extra,
    ...(offline ? [{ label: 'Download', icon: <CloudDownload {...ic} />, onPress: () => bulkDownload(ids) }] : []),
    // Song info, combining, versions/stems of another song, delete…
    {
      label: 'More',
      icon: <MoreHorizontal {...ic} />,
      onPress: () =>
        openBulkMenu(ids, {
          extra: extra.map((a) => ({ label: a.label, icon: a.icon, onPress: a.onPress, destructive: a.danger })),
          done: onDone,
        }),
    },
  ];
  const off = !ids.length;
  return (
    <Animated.View entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={[styles.bar, { bottom }]}>
      {actions.map((a) => (
        <Touchable key={a.label} onPress={a.onPress} disabled={off} haptics accessibilityLabel={a.label} style={[styles.action, off && { opacity: 0.35 }]}>
          {a.icon}
          <Text numberOfLines={1} style={[styles.actionText, a.danger && { color: colors.danger }]}>
            {a.label}
          </Text>
        </Touchable>
      ))}
    </Animated.View>
  );
}

const TICK = 24;
/** Space between a row's circle and its cover. */
const TICK_GAP = 12;

/**
 * The circle at the start of a row in select mode. It slides in from the left edge and nudges the row
 * over, and slides back out. Always in the row (with no width while closed), so both ways animate.
 */
export function SelectTick({ open, on }: { open: boolean; on: boolean }) {
  // Rows scrolled into view while selecting start open.
  const shown = useSharedValue(open ? 1 : 0);
  const fill = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    shown.set(open ? withSpring(1, { damping: 19, stiffness: 260 }) : withTiming(0, { duration: 170 }));
  }, [open, shown]);
  useEffect(() => {
    fill.set(on ? withSpring(1, { damping: 14, stiffness: 380 }) : withTiming(0, { duration: 110 }));
  }, [on, fill]);
  const slot = useAnimatedStyle(() => {
    const p = Math.max(0, shown.get());
    return { width: p * (TICK + TICK_GAP), opacity: Math.min(1, p) };
  });
  const circle = useAnimatedStyle(() => {
    const p = shown.get();
    return { transform: [{ translateX: (p - 1) * (TICK + TICK_GAP) }, { scale: 0.5 + 0.5 * p }] };
  });
  const filled = useAnimatedStyle(() => ({ opacity: Math.min(1, fill.get()), transform: [{ scale: 0.4 + 0.6 * fill.get() }] }));
  return (
    <Animated.View style={[styles.tickSlot, slot]}>
      <Animated.View style={[styles.tick, circle]}>
        <Animated.View style={[styles.tickOn, filled]}>
          <Check size={14} color={colors.accentText} strokeWidth={3} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', height: 48, paddingHorizontal: 16 },
  headerBtn: { width: 96, height: 48, justifyContent: 'center' },
  headerText: { fontFamily: fonts.medium, fontSize: 16, color: colors.text },
  count: { flex: 1, textAlign: 'center', fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
  bar: {
    position: 'absolute',
    left: CHROME_SIDE,
    right: CHROME_SIDE,
    height: SELECT_BAR_H,
    borderRadius: 22,
    backgroundColor: '#1C1C1F',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2E2E33',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  action: { flex: 1, height: SELECT_BAR_H, alignItems: 'center', justifyContent: 'center', gap: 4 },
  actionText: { fontFamily: fonts.medium, fontSize: 11, color: colors.text },
  statusIcon: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: colors.text, margin: 2 },
  tickSlot: { height: TICK },
  tick: { width: TICK, height: TICK, borderRadius: TICK / 2, borderWidth: 1.5, borderColor: colors.textFaint },
  // Covers the ring, border included.
  tickOn: { position: 'absolute', top: -1.5, left: -1.5, width: TICK, height: TICK, borderRadius: TICK / 2, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
});
