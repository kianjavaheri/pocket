// A long page on a computer: something at the top that scrolls away, a bar that stays, and under it lines of which
// only the ones in view are drawn. Every line's height is known, so a page can open where it was left (place.ts).
import { type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';
import { scrollAt } from './place';

export interface LinesRef {
  /** The first and last line you can see all of. */
  inView(): [number, number];
  /** Scrolls just far enough to see all of it. */
  show(line: number): void;
}

type Box = React.ComponentRef<typeof View>;

/** Lines drawn past the edges, so scrolling a little shows nothing new. */
const AHEAD = 14;

/** Above `y` ends the line before this one. */
function lineAt(starts: number[], y: number) {
  let [lo, hi] = [0, starts.length - 2];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

export function Lines({
  ref,
  place,
  heights,
  line,
  keyOf,
  top,
  bar,
  behind,
  empty,
  footer,
  gutter,
  onWidth,
}: {
  ref?: Ref<LinesRef>;
  /** Which one this is, as in place.ts. */
  place: string;
  heights: number[];
  line: (i: number) => ReactNode;
  keyOf: (i: number) => string;
  top: ReactNode;
  bar: ReactNode;
  /** Behind the top and the bar. */
  behind?: ReactNode;
  empty?: ReactNode;
  footer?: ReactNode;
  gutter: number;
  onWidth: (width: number) => void;
}) {
  const scroller = useRef<Box>(null);
  const barBox = useRef<Box>(null);
  const body = useRef<Box>(null);
  const starts = useMemo(() => heights.reduce((all, h) => (all.push(all[all.length - 1]! + h), all), [0]), [heights]);
  const [stuck, setStuck] = useState(false);
  const [range, setRange] = useState(() => {
    // (Before there's a page to measure.)
    const from = lineAt(starts, Math.max(0, scrollAt(place) - 400));
    return { from, to: from + 50 };
  });

  useLayoutEffect(() => {
    const el = scroller.current as unknown as HTMLElement | null;
    const list = body.current as unknown as HTMLElement | null;
    const head = barBox.current as unknown as HTMLElement | null;
    if (!el || !list || !head) return;
    const look = () => {
      const from = el.scrollTop - list.offsetTop;
      const first = lineAt(starts, from);
      const last = lineAt(starts, from + el.clientHeight) + 1;
      setStuck(el.scrollTop > 0 && el.scrollTop >= list.offsetTop - head.offsetHeight - 1);
      const end = starts.length - 1;
      setRange((r) => (r.from <= Math.max(0, first - 3) && r.to >= Math.min(end, last + 3) && r.to - r.from < last - first + AHEAD * 3 ? r : { from: Math.max(0, first - AHEAD), to: last + AHEAD }));
    };
    look();
    el.addEventListener('scroll', look, { passive: true });
    const sized = new ResizeObserver(look);
    sized.observe(el);
    return () => {
      el.removeEventListener('scroll', look);
      sized.disconnect();
    };
  }, [starts]);

  useImperativeHandle(ref, () => {
    const box = () => {
      const el = scroller.current as unknown as HTMLElement;
      const bar = (barBox.current as unknown as HTMLElement).offsetHeight;
      const from = (body.current as unknown as HTMLElement).offsetTop;
      return { el, bar, from };
    };
    return {
      inView() {
        const { el, bar, from } = box();
        const first = lineAt(starts, Math.max(0, el.scrollTop + bar - from));
        const last = lineAt(starts, el.scrollTop + el.clientHeight - from);
        const whole = starts[first]! < el.scrollTop + bar - from - 1 ? first + 1 : first;
        return [whole, Math.max(whole, starts[last + 1]! > el.scrollTop + el.clientHeight - from + 1 ? last - 1 : last)];
      },
      show(i) {
        const { el, bar, from } = box();
        const top = from + starts[i]!;
        const bottom = from + starts[i + 1]!;
        // The first one comes with what's above it.
        if (i <= 1 && top - bar < el.scrollTop) el.scrollTop = 0;
        else if (top - bar < el.scrollTop) el.scrollTop = top - bar;
        else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
      },
    };
  }, [starts]);

  const end = Math.min(range.to, heights.length);
  const from = Math.min(range.from, end);
  const shown = [];
  for (let i = from; i < end; i++) shown.push(<View key={keyOf(i)}>{line(i)}</View>);

  return (
    <View ref={scroller} style={styles.scroller}>
      <View style={styles.page} onLayout={(e) => onWidth(e.nativeEvent.layout.width)}>
        {behind}
        <View style={{ paddingHorizontal: gutter }}>{top}</View>
        <View ref={barBox} style={[styles.bar, { paddingHorizontal: gutter }, stuck && { backgroundColor: colors.bg }]}>
          {bar}
        </View>
        <View ref={body} style={{ paddingHorizontal: gutter, paddingBottom: 28 }}>
          <View style={{ height: starts[from] }} />
          {shown}
          <View style={{ height: starts[heights.length]! - starts[end]! }} />
          {heights.length ? null : empty}
          {footer}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // (The browser moving the page by itself as lines come and go would fight with the spaces above and below them.)
  scroller: { flex: 1, overflowY: 'auto', overflowX: 'hidden', overflowAnchor: 'none' } as object,
  page: { minHeight: '100%', position: 'relative' },
  bar: { position: 'sticky', top: 0, zIndex: 2, userSelect: 'none', WebkitUserSelect: 'none' } as object,
});
