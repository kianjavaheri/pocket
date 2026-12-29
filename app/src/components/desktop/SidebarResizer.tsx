import { useState } from 'react';
import { View } from 'react-native';

import { colors } from '@/theme';
import { dom } from './dom';
import { QUEUE_DEFAULT, setQueueWidth, SIDEBAR_DEFAULT, setSidebarWidth } from './tabs';

/** Hold the resize cursor app-wide while dragging (the pointer can outrun the strip). */
const setBodyCursor = (c: string) => document.body.style.setProperty('cursor', c);

/**
 * Invisible strip over the inner edge of the sidebar (or the queue, on the other side): hover shows the column-resize cursor and a
 * highlight, drag resizes, double-click resets.
 */
export function SidebarResizer({ queue, width, max, onResizing }: { queue?: boolean; width: number; /** Leaves the page its room. */ max: number; onResizing: (active: boolean) => void }) {
  const set = (w: number) => (queue ? setQueueWidth : setSidebarWidth)(Math.min(w, max));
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
      if (drag && e.buttons & 1) set(drag.w + (e.clientX - drag.x) * (queue ? -1 : 1));
    },
    onPointerUp: end,
    onPointerCancel: end,
    onClick: (e: MouseEvent) => {
      if (e.detail !== 2) return;
      end();
      set(queue ? QUEUE_DEFAULT : SIDEBAR_DEFAULT);
    },
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': queue ? 'Resize queue' : 'Resize sidebar',
    title: '',
  });

  const active = hover || !!drag;
  return (
    <View
      {...handlers}
      style={{ position: 'absolute', top: 0, bottom: 0, [queue ? 'right' : 'left']: width - 4, width: 8, zIndex: 20, alignItems: 'center', cursor: 'col-resize' as 'auto' }}>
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
