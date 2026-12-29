// A page that scrolls right up to its edge. On Windows a scrollbar takes up a strip beside what it scrolls, and on
// a page with a colored top that strip shows: the color stops short of the edge while the tab above doesn't. So
// there it has a thumb of its own, on top of the page, like a Mac's.
import { useEffect, useRef } from 'react';
import { ScrollView, type ScrollViewProps, StyleSheet, View } from 'react-native';

import { dom } from './dom';

const overlaid = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|Android/i.test(navigator.platform + navigator.userAgent);
const LEAST = 40;
const EDGE = 3;

export function PageScroll(props: ScrollViewProps) {
  return overlaid ? <ScrollView {...props} /> : <WithThumb {...props} />;
}

function WithThumb({ style, children, ...props }: ScrollViewProps) {
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const thumb = useRef<React.ComponentRef<typeof View>>(null);
  useEffect(() => {
    const page = scroller.current?.getScrollableNode() as unknown as HTMLElement | undefined;
    const bar = thumb.current as unknown as HTMLElement | null;
    if (!page || !bar) return;
    /** How far the thumb goes, and the page with it. */
    const room = () => {
      const track = page.clientHeight - EDGE * 2;
      const size = Math.max(LEAST, (track * page.clientHeight) / Math.max(1, page.scrollHeight));
      return { size, way: track - size, hidden: page.scrollHeight - page.clientHeight };
    };
    const place = () => {
      const { size, way, hidden } = room();
      bar.style.display = hidden > 1 ? '' : 'none';
      bar.style.height = `${size}px`;
      bar.style.transform = `translateY(${hidden > 0 ? (page.scrollTop / hidden) * way : 0}px)`;
    };
    let from: { y: number; top: number } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      from = { y: e.clientY, top: page.scrollTop };
    };
    const move = (e: PointerEvent) => {
      const { way, hidden } = room();
      if (from && way > 0) page.scrollTop = from.top + ((e.clientY - from.y) / way) * hidden;
    };
    const up = () => (from = null);
    const sizes = new ResizeObserver(place);
    sizes.observe(page);
    if (page.firstElementChild) sizes.observe(page.firstElementChild);
    page.addEventListener('scroll', place, { passive: true });
    bar.addEventListener('pointerdown', down);
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
    place();
    return () => {
      sizes.disconnect();
      page.removeEventListener('scroll', place);
      bar.removeEventListener('pointerdown', down);
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
    };
  }, []);
  return (
    <View {...dom({ dataSet: { pageScroll: '' } })} style={[style, { minHeight: 0 }]}>
      <ScrollView ref={scroller} {...props} style={StyleSheet.absoluteFill} showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
      <View ref={thumb} {...dom({ dataSet: { pageThumb: '' } })} style={styles.thumb} />
    </View>
  );
}

const styles = StyleSheet.create({
  /** Easier to catch than it looks: the part that's drawn is thinner (dom.ts). */
  thumb: { position: 'absolute', top: EDGE, right: 0, width: 12, height: LEAST },
});
