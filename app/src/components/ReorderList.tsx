// iPhone: a collection's songs with a handle each, to drag into any order.
import type { Track } from '@shared/types';
import { GripVertical } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  measure,
  scrollTo,
  type SharedValue,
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
  // Rows stay put in React and are only moved by their position here, so letting go never flickers.
  const [rows] = useState(tracks);
  const order = useSharedValue(rows.map((t) => t.id));
  const drag = useSharedValue<Drag | null>(null);
  /** Top of the row being dragged. */
  const dragTop = useSharedValue(0);
  const ref = useAnimatedRef<Animated.ScrollView>();
  const scroll = useScrollOffset(ref);
  const total = rows.length * ROW_H;

  useFrameCallback(() => {
    'worklet';
    const d = drag.get();
    if (!d) return;
    const above = d.top + EDGE - d.finger;
    const below = d.finger - (d.top + d.height - bottom - EDGE);
    const step = above > 0 ? -Math.min(14, above / 5) : below > 0 ? Math.min(14, below / 5) : 0;
    const end = Math.max(0, total + bottom - d.height);
    if (step) scrollTo(ref, 0, Math.max(0, Math.min(end, scroll.get() + step)), false);

    const top = Math.max(0, Math.min(total - ROW_H, d.from + (d.finger - d.top + scroll.get()) - d.grab));
    dragTop.set(top);
    const to = Math.round(top / ROW_H);
    const ids = order.get();
    if (ids[to] === d.id) return;
    const next = ids.filter((x) => x !== d.id);
    next.splice(to, 0, d.id);
    order.set(next);
    scheduleOnRN(haptic);
  });

  return (
    <Animated.ScrollView ref={ref} scrollEventThrottle={16} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottom }}>
      <View style={{ height: total }}>
        {rows.map((t) => (
          <Row key={t.id} track={t} order={order} drag={drag} dragTop={dragTop} scroll={scroll} list={ref} onOrder={onOrder} />
        ))}
      </View>
    </Animated.ScrollView>
  );
}

function Row({
  track,
  order,
  drag,
  dragTop,
  scroll,
  list,
  onOrder,
}: {
  track: Track;
  order: SharedValue<string[]>;
  drag: SharedValue<Drag | null>;
  dragTop: SharedValue<number>;
  scroll: SharedValue<number>;
  list: ReturnType<typeof useAnimatedRef<Animated.ScrollView>>;
  onOrder: (ids: string[]) => void;
}) {
  const { id } = track;
  /** 1 for as long as it's gliding into place, so it stays above the others. */
  const settling = useSharedValue(0);

  const pan = usePanGesture({
    minDistance: 0,
    shouldCancelWhenOutside: false,
    onActivate: (e) => {
      'worklet';
      const box = measure(list);
      if (!box || drag.get()) return;
      const from = order.get().indexOf(id) * ROW_H;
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
      scheduleOnRN(onOrder, order.get());
    },
  });

  const place = useAnimatedStyle(() => {
    const held = drag.get()?.id === id;
    return {
      transform: [{ translateY: held ? dragTop.get() : withTiming(order.get().indexOf(id) * ROW_H, SETTLE) }, { scale: withTiming(held ? 1.02 : 1, SETTLE) }],
      zIndex: held ? 2 : settling.get() > 0 ? 1 : 0,
      backgroundColor: held ? colors.surfaceHigh : 'transparent',
    };
  });

  return (
    <Animated.View style={[styles.row, place]}>
      <Cover title={track.title} url={track.coverUrl} size={46} radius={7} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text numberOfLines={1} style={styles.title}>
          {track.title}
        </Text>
      </View>
      <GestureDetector gesture={pan}>
        <View style={styles.handle} accessibilityLabel={`Drag ${track.title}`}>
          <GripVertical size={20} color={colors.textDim} strokeWidth={1.8} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Same reach into the margin as the normal rows (TrackRow).
  row: { position: 'absolute', left: -8, right: -8, top: 0, height: ROW_H, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, borderRadius: 12 },
  title: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
  handle: { width: 56, height: ROW_H, alignItems: 'center', justifyContent: 'center' },
});
