import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { dom } from '@/components/desktop/dom';
import { Text } from '@/components/primitives';
import { colors, fonts } from '@/theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createPortal } = require('react-dom') as { createPortal: (node: ReactNode, container: Element) => ReactNode };

const DELAY_MS = 650;

/**
 * Desktop/web hover tooltip shown after hovering for a beat. Portaled to `document.body` so
 * parent stacking contexts or scroll containers never clip or cover it.
 */
export function Tooltip({ text, delay = DELAY_MS, children }: { text: string; delay?: number; children: ReactNode }) {
  const [hovering, setHovering] = useState(false);
  const [rect, setRect] = useState<{ cx: number; top: number; bottom: number } | null>(null);
  const anchor = useRef<React.ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!hovering) return;
    const t = setTimeout(() => {
      const el = anchor.current as unknown as HTMLElement | null;
      const r = el?.getBoundingClientRect();
      if (!r) return;
      setRect({ cx: r.left + r.width / 2, top: r.top, bottom: r.bottom });
    }, delay);
    return () => clearTimeout(t);
  }, [hovering, delay]);

  const hide = () => {
    setHovering(false);
    setRect(null);
  };

  return (
    <>
      <View
        ref={anchor}
        {...dom({
          onMouseEnter: () => setHovering(true),
          onMouseLeave: hide,
          onPointerDown: hide,
        })}>
        {children}
      </View>
      {hovering && rect && typeof document !== 'undefined' ? createPortal(<TooltipPill text={text} anchor={rect} />, document.body) : null}
    </>
  );
}

function TooltipPill({ text, anchor }: { text: string; anchor: { cx: number; top: number; bottom: number } }) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current as unknown as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setBox({ w: r.width, h: r.height });
  }, [text]);

  const above = anchor.top > 44;
  const w = box?.w ?? 0;
  const h = box?.h ?? 0;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, anchor.cx - w / 2));
  const top = above ? anchor.top - h - 8 : anchor.bottom + 8;

  return (
    <View ref={ref} pointerEvents="none" {...dom({ role: 'tooltip' })} style={[styles.tip, { left, top, opacity: box ? 1 : 0 }]}>
      <Text numberOfLines={1} style={styles.text}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tip: {
    position: 'fixed' as 'absolute',
    zIndex: 2500,
    backgroundColor: '#1D1D21',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#34343A',
    boxShadow: '0 6px 20px rgba(0,0,0,0.55)',
    pointerEvents: 'none',
  },
  text: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: colors.text,
    whiteSpace: 'nowrap',
  } as object,
});
