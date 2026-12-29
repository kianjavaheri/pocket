// iPhone select mode: tick songs in a list, then act on all of them from a bar above the player.
import { Check, CloudDownload, ListPlus, MoreHorizontal, Tag } from 'lucide-react-native';
import { createContext, type ReactNode, use, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe, type SharedValue, useSharedValue } from 'react-native-reanimated';
import { createStore, type StoreApi, useStore } from 'zustand';

import { bulkDownload, openBulkMenu, openBulkStatus, openBulkTags } from '@/components/bulk';
import { openAddToCollection } from '@/components/collections';
import { useDownloads } from '@/stores/downloads';
import { colors, fonts } from '@/theme';
import { CHROME_GAP, CHROME_SIDE, useBottomChrome } from './bottomChrome';
import { haptic, Text, Touchable } from './primitives';

export const SELECT_BAR_H = 62;

interface Picking {
  selecting: boolean;
  picked: string[];
}
interface Selection {
  store: StoreApi<Picking>;
  /** The same as `selecting`, for gestures. */
  on: SharedValue<boolean>;
}

/**
 * Around a list whose songs can be ticked. The rows don't hear about it from the screen: that drew the whole
 * list anew, and the button took a moment. Only what changes in a row looks here.
 */
export const SelectionContext = createContext<Selection | null>(null);

const nothing = createStore<Picking>(() => ({ selecting: false, picked: [] }));
/** For a row's pieces. */
export const useSelecting = () => useStore(use(SelectionContext)?.store ?? nothing, (s) => s.selecting);
export const usePicked = (id: string) => useStore(use(SelectionContext)?.store ?? nothing, (s) => s.selecting && s.picked.includes(id));

export function useSelection(visibleIds: string[]) {
  const on = useSharedValue(false);
  const [store] = useState(() => createStore<Picking>(() => ({ selecting: false, picked: [] })));
  const { selecting, picked } = useStore(store);
  const [row] = useState(() => ({
    start: (id?: string) => {
      on.set(true);
      store.setState({ selecting: true, picked: id ? [id] : [] });
    },
    stop: () => {
      on.set(false);
      store.setState({ selecting: false, picked: [] });
    },
    toggle: (id: string) => {
      haptic();
      store.setState(({ picked: p }) => ({ picked: p.includes(id) ? p.filter((x) => x !== id) : [...p, id] }));
    },
    /** For `SelectionContext`. */
    context: { store, on },
  }));
  // Only songs still in the list count (filtered away or deleted ones drop out).
  const ids = useMemo(() => picked.filter((id) => visibleIds.includes(id)), [picked, visibleIds]);
  return {
    ...row,
    selecting,
    picked: ids,
    allPicked: !!visibleIds.length && ids.length === visibleIds.length,
    toggleAll: () => store.setState({ picked: ids.length === visibleIds.length ? [] : visibleIds }),
  };
}

/** Replaces a screen's title row while selecting. */
export function SelectHeader({ count, allPicked, onToggleAll, onDone }: { count: number; allPicked: boolean; onToggleAll: () => void; onDone: () => void }) {
  return (
    <View style={styles.header}>
      <Touchable onPress={onToggleAll} hitSlop={10} style={styles.headerBtn}>
        <Text style={styles.headerText}>{allPicked ? 'Deselect all' : 'Select all'}</Text>
      </Touchable>
      <Text style={styles.count}>{count ? `${count} selected` : 'Select songs'}</Text>
      <Touchable onPressIn={onDone} onPress={onDone} hitSlop={10} style={[styles.headerBtn, { alignItems: 'flex-end' }]}>
        <Text style={[styles.headerText, { fontFamily: fonts.semibold }]}>Done</Text>
      </Touchable>
    </View>
  );
}

export interface SelectAction {
  label: string;
  icon: ReactNode;
  onPress: () => void;
  danger?: boolean;
}

/** From behind the player and the tab bar. */
const rise = new Keyframe({ from: { transform: [{ translateY: 190 }] }, to: { transform: [{ translateY: 0 }], easing: Easing.out(Easing.cubic) } }).duration(260);
const sink = new Keyframe({ from: { transform: [{ translateY: 0 }] }, to: { transform: [{ translateY: 190 }], easing: Easing.in(Easing.cubic) } }).duration(200);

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
    <Animated.View entering={rise} exiting={sink} style={[styles.bar, { bottom }]}>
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
 * The circle at the start of a row in select mode. There at once, for all rows: moving every row
 * over a frame at a time was too much for the phone.
 */
export function SelectTick({ open, on }: { open: boolean; on: boolean }) {
  if (!open) return null;
  return <View style={[styles.tick, on && styles.tickOn]}>{on ? <Check size={14} color={colors.accentText} strokeWidth={3} /> : null}</View>;
}

/** In a row of a list with a `SelectionContext`. */
export const RowTick = ({ id }: { id: string }) => <SelectTick open={useSelecting()} on={usePicked(id)} />;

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
  tick: { width: TICK, height: TICK, marginRight: TICK_GAP, borderRadius: TICK / 2, borderWidth: 1.5, borderColor: colors.textFaint, alignItems: 'center', justifyContent: 'center' },
  tickOn: { borderColor: colors.text, backgroundColor: colors.text },
});
