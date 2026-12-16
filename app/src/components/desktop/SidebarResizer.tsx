import { useState } from 'react';
import { View } from 'react-native';

import { colors } from '@/theme';
import { dom } from './dom';
import { SIDEBAR_DEFAULT, setSidebarWidth, useTabs } from './tabs';

/** Hold the resize cursor app-wide while dragging (the pointer can outrun the strip). */
const setBodyCursor = (c: string) => document.body.style.setProperty('cursor', c);

/**
 * Invisible strip over the sidebar's right edge: hover shows the column-resize cursor and a
 * highlight, drag resizes, double-click resets.
 */
export function SidebarResizer({ onResizing }: { onResizing: (active: boolean) => void }) {
  const width = useTabs((s) => s.sidebarWidth);
  const [drag, setDrag] = useState<{ x: number; w: number } | null>(null);
  const [hover, setHover] = useState(false);

  const end = () => {
    setDrag(null);
    onResizing(false);
    setBodyCursor('');
  };

  const handlers = dom({
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDrag({ x: e.clientX, w: width });
      onResizing(true);
      setBodyCursor('col-resize');
    },
    onPointerMove: (e: PointerEvent) => {
      // Only while the button is held (a stray move after release must not snap the width back).
      if (drag && e.buttons & 1) setSidebarWidth(drag.w + e.clientX - drag.x);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onClick: (e: MouseEvent) => {
      if (e.detail !== 2) return;
      end();
      setSidebarWidth(SIDEBAR_DEFAULT);
    },
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': 'Resize sidebar',
    title: '',
  });

  const active = hover || !!drag;
  return (
    <View
      {...handlers}
      style={{ position: 'absolute', top: 0, bottom: 0, left: width - 4, width: 8, zIndex: 20, alignItems: 'center', cursor: 'col-resize' as 'auto' }}>
      <View
        pointerEvents="none"
        style={{
          width: 2,
          height: '100%',
          backgroundColor: active ? colors.textFaint : 'transparent',
          opacity: drag ? 1 : 0.7,
          transitionProperty: 'background-color',
          transitionDuration: '120ms',
        } as object}
      />
    </View>
  );
}
