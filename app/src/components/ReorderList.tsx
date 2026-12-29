// Rows with a handle each, to drag into any order: a collection's songs (iPhone), the clips in the touch editor.
import type { Track } from '@shared/types';
import { GripVertical } from 'lucide-react-native';
import { type ReactNode, use, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, type NativeGesture, type PanGesture, useNativeGesture, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  measure,
  scrollTo,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useScrollOffset,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { haptic, Text } from './primitives';
import { SheetSwipe } from './sheetDismiss';

const ROW_H = 60;
/** This close to the top or bottom edge, the list scrolls along. */
const EDGE = 80;
const SETTLE = { duration: 180 };

interface Drag {
  id: string;
  /** Where the row was picked up, down the list. */
  from: number;
  /** How far down the list the finger was. */
  grab: number;
  /** The finger on the screen now. */
  finger: number;
  /** The list's place on the screen. */
  top: number;
  height: number;
}

/** `onOrder` gets the new order each time a song is let go. */
export function ReorderList({ tracks, bottom, onOrder }: { tracks: Track[]; bottom: number; onOrder: (ids: string[]) => void }) {
  // The order it's dragged into is only here until it's saved: what comes back meanwhile doesn't move anything.
  const [rows] = useState(tracks);
  const [ids] = useState(() => rows.map((t) => t.id));
  const byId = new Map(rows.map((t) => [t.id, t]));
  return (
    <ReorderRows
      ids={ids}
      rowHeight={ROW_H}
      bottom={bottom}
      onOrder={onOrder}
      label={(id) => `Drag ${byId.get(id)?.title}`}
      renderRow={(id) => {
        const t = byId.get(id)!;
        return (
          <>
            <Cover title={t.title} url={t.coverUrl} size={46} radius={7} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text numberOfLines={1} style={styles.title}>
                {t.title}
              </Text>
            </View>
          </>
        );
      }}
    />
  );
}

interface RowsProps {
  /** The rows in order. One that's added, gone or moved from outside slides there. */
  ids: string[];
  rowHeight: number;
  bottom: number;
  renderRow: (id: string) => ReactNode;
  label: (id: string) => string;
  onOrder: (ids: string[], moved: string) => void;
  /** Kept in view. */
  current?: string;
  footer?: ReactNode;
}

export function ReorderRows({ ids, rowHeight, bottom, renderRow, label, onOrder, current, footer }: RowsProps) {
  // Rows are only moved by their position here, never by React, so letting go never flickers.
  const order = useSharedValue(ids);
  const drag = useSharedValue<Drag | null>(null);
  /** Top of the row being dragged. */
  const dragTop = useSharedValue(0);
  const ref = useAnimatedRef<Animated.ScrollView>();
  const scroll = useScrollOffset(ref);
  const total = ids.length * rowHeight;
  /** In a sheet: at the top, a swipe down takes the sheet along instead of this. */
  const sheet = use(SheetSwipe);
  const scrolling = useNativeGesture({ disallowInterruption: true, shouldCancelWhenOutside: false, simultaneousWith: sheet?.pan });
  const sheetScroll = sheet?.scrollY;
  useAnimatedReaction(
    () => scroll.get(),
    (y) => sheetScroll?.set(y),
  );
  const key = ids.join();
  useEffect(() => {
    order.set(key ? key.split(',') : []);
  }, [key, order]);

  const [height, setHeight] = useState(0);
  const at = current ? ids.indexOf(current) : -1;
  useEffect(() => {
    if (at < 0 || !height || drag.get()) return;
    const top = at * rowHeight;
    const now = scroll.get();
    const to = top < now ? top : top + rowHeight > now + height - bottom ? top + rowHeight - height + bottom : now;
    if (to !== now) ref.current?.scrollTo({ y: Math.max(0, to), animated: true });
  }, [at, height, rowHeight, bottom, drag, scroll, ref]);

  useFrameCallback(() => {
    'worklet';
    const d = drag.get();
    if (!d) return;
    const above = d.top + EDGE - d.finger;
    const below = d.finger - (d.top + d.height - bottom - EDGE);
    const step = above > 0 ? -Math.min(14, above / 5) : below > 0 ? Math.min(14, below / 5) : 0;
    const end = Math.max(0, total + bottom - d.height);
    if (step) scrollTo(ref, 0, Math.max(0, Math.min(end, scroll.get() + step)), false);

    const top = Math.max(0, Math.min(total - rowHeight, d.from + (d.finger - d.top + scroll.get()) - d.grab));
    dragTop.set(top);
    const to = Math.round(top / rowHeight);
    const now = order.get();
    if (now[to] === d.id) return;
    const next = now.filter((x) => x !== d.id);
    next.splice(to, 0, d.id);
    order.set(next);
    scheduleOnRN(haptic);
  });

  const list = (
    <Animated.ScrollView
      ref={ref}
      scrollEventThrottle={16}
      bounces={!sheet}
      scrollEnabled={!sheet?.locked}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottom }}>
      <View style={{ height: total }}>
        {ids.map((id, i) => (
          <Row key={id} id={id} index={i} height={rowHeight} label={label(id)} order={order} drag={drag} dragTop={dragTop} scroll={scroll} list={ref} still={sheet ? [sheet.pan, scrolling] : undefined} onOrder={onOrder}>
            {renderRow(id)}
          </Row>
        ))}
      </View>
      {footer}
    </Animated.ScrollView>
  );
  return sheet ? <GestureDetector gesture={scrolling}>{list}</GestureDetector> : list;
}

function Row({
  id,
  index,
  height,
  label,
  order,
  drag,
  dragTop,
  scroll,
  list,
  still,
  onOrder,
  children,
}: {
  id: string;
  /** Where it is until the others know about it. */
  index: number;
  height: number;
  label: string;
  order: SharedValue<string[]>;
  drag: SharedValue<Drag | null>;
  dragTop: SharedValue<number>;
  scroll: SharedValue<number>;
  list: ReturnType<typeof useAnimatedRef<Animated.ScrollView>>;
  /** In a sheet: its swipe and the list's scrolling, which a drag here keeps still. */
  still?: (PanGesture | NativeGesture)[];
  onOrder: (ids: string[], moved: string) => void;
  children: ReactNode;
}) {
  /** 1 for as long as it's gliding into place, so it stays above the others. */
  const settling = useSharedValue(0);

  const pan = usePanGesture({
    minDistance: 0,
    shouldCancelWhenOutside: false,
    block: still,
    onActivate: (e) => {
      'worklet';
      const box = measure(list);
      if (!box || drag.get()) return;
      const from = order.get().indexOf(id) * height;
      dragTop.set(from);
      drag.set({ id, from, grab: e.absoluteY - box.pageY + scroll.get(), finger: e.absoluteY, top: box.pageY, height: box.height });
      scheduleOnRN(haptic);
    },
    onUpdate: (e) => {
      'worklet';
      const d = drag.get();
      if (d?.id === id) drag.set({ ...d, finger: e.absoluteY });
    },
    onFinalize: () => {
      'worklet';
      if (drag.get()?.id !== id) return;
      drag.set(null);
      // On top of the others until it's back in line.
      settling.set(1);
      settling.set(withTiming(0, SETTLE));
      scheduleOnRN(onOrder, order.get(), id);
    },
  });

  const place = useAnimatedStyle(() => {
    const held = drag.get()?.id === id;
    const at = order.get().indexOf(id);
    return {
      transform: [{ translateY: held ? dragTop.get() : withTiming((at < 0 ? index : at) * height, SETTLE) }, { scale: withTiming(held ? 1.02 : 1, SETTLE) }],
      zIndex: held ? 2 : settling.get() > 0 ? 1 : 0,
      backgroundColor: held ? colors.surfaceHigh : 'transparent',
    };
  });

  return (
    <Animated.View style={[styles.row, { height }, place]}>
      {children}
      <GestureDetector gesture={pan}>
        <View style={[styles.handle, { height }]} accessibilityLabel={label}>
          <GripVertical size={20} color={colors.textDim} strokeWidth={1.8} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Same reach into the margin as the normal rows (TrackRow).
  row: { position: 'absolute', left: -8, right: -8, top: 0, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, borderRadius: 12 },
  title: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
  handle: { width: 56, alignItems: 'center', justifyContent: 'center' },
});
