import type { ReactNode } from 'react';
import { Platform, View, type ViewStyle } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { withSpring } from 'react-native-reanimated';

import { dom } from './desktop/dom';
import { SHEET_SPRING, type SheetDrive, type useSheetDismiss } from './sheetDismiss';
import { followFinger } from './verticalDrag';

function pull(e: PointerEvent, { sheetY, screenH, onClosed }: SheetDrive) {
  followFinger(e, 1, {
    start: () => {},
    move: (dy) => sheetY.set(Math.max(0, dy)),
    end: (dy, velocity, canceled) => {
      const h = screenH.get();
      const close = !canceled && (dy > h * 0.22 || (dy > 24 && velocity > 650));
      sheetY.set(withSpring(close ? h : 0, { ...SHEET_SPRING, velocity }));
      if (close) onClosed();
    },
  });
}

/** A page of the track sheet that doesn't scroll: a swipe down anywhere on it closes it. */
export function PullDown({ sheet, dismiss, style = { flex: 1 }, children }: { sheet: SheetDrive; dismiss: ReturnType<typeof useSheetDismiss>; style?: ViewStyle; children: ReactNode }) {
  if (Platform.OS === 'web') {
    return (
      <View {...dom({ onPointerDown: (e: PointerEvent) => pull(e, sheet) })} style={[style, { touchAction: 'none', userSelect: 'none' } as object]}>
        {children}
      </View>
    );
  }
  return (
    <GestureDetector gesture={dismiss.pan}>
      <View style={style}>{children}</View>
    </GestureDetector>
  );
}
