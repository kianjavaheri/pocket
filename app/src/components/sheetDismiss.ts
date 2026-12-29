// Swipe-down-to-close for the iPhone track sheet, from anywhere on it (not just the header).
//
// The drag runs alongside the sheet's scroll view instead of racing it: while the content is
// scrolled down, a downward swipe scrolls back up first, and once it reaches the top the same
// swipe carries on pulling the sheet down (like Apple Music). The waveform opts out, so scrubbing
// and dragging loop handles never move the sheet.
import { createContext, useState } from 'react';
import { type NativeGesture, useLongPressGesture, usePanGesture } from 'react-native-gesture-handler';
import { type SharedValue, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from './primitives';

export const SHEET_SPRING = { damping: 28, stiffness: 300, mass: 0.85 };

export interface SheetDrive {
  /** The sheet's offset from the top (0 = open, screen height = closed). */
  sheetY: SharedValue<number>;
  screenH: SharedValue<number>;
  /** Called once a swipe has sent the sheet away. */
  onClosed: () => void;
  /** It has no waveform to wait for (`hold` is nowhere on it, and waiting for it could be forever). */
  plain?: boolean;
}

/** For a list inside a dialog that's swiped away from anywhere (Sheet.tsx). */
export const SheetSwipe = createContext<ReturnType<typeof useSheetDismiss> | null>(null);

const noop = () => {};

export function useSheetDismiss(sheet: SheetDrive | undefined) {
  const enabled = !!sheet;
  const fallbackY = useSharedValue(0);
  const fallbackH = useSharedValue(1);
  const sheetY = sheet?.sheetY ?? fallbackY;
  const screenH = sheet?.screenH ?? fallbackH;
  const onClosed = sheet?.onClosed ?? noop;

  /** Content offset of the scroll view (0 = at the top). */
  const scrollY = useSharedValue(0);
  /** The sheet itself is following the finger (not just the content scrolling). */
  const dragging = useSharedValue(false);
  /** Finger travel when the sheet started following, so it moves from where the content hit the top. */
  const base = useSharedValue(0);
  const [scrollGesture, setScrollGesture] = useState<NativeGesture | null>(null);
  /** While the sheet is pulled down the content must not scroll along with it. */
  const [locked, setLocked] = useState(false);

  // Never fires: just keeps the sheet drag waiting while a finger is on the waveform.
  const hold = useLongPressGesture({ enabled, minDuration: 3_600_000, maxDistance: 100_000 });

  const pan = usePanGesture({
    enabled,
    activeOffsetY: 10,
    failOffsetX: [-18, 18],
    requireToFail: sheet?.plain ? undefined : hold,
    simultaneousWith: scrollGesture ?? undefined,
    onActivate: () => {
      'worklet';
      dragging.set(false);
    },
    onUpdate: (e) => {
      'worklet';
      if (!dragging.get()) {
        if (scrollY.get() > 1 || e.translationY <= 0) return;
        dragging.set(true);
        base.set(e.translationY);
        scheduleOnRN(setLocked, true);
      }
      sheetY.set(Math.max(0, e.translationY - base.get()));
    },
    onDeactivate: (e) => {
      'worklet';
      if (!dragging.get()) return;
      dragging.set(false);
      scheduleOnRN(setLocked, false);
      const h = screenH.get();
      const moved = e.translationY - base.get();
      const close = moved > h * 0.22 || (moved > 24 && e.velocityY > 650);
      sheetY.set(withSpring(close ? h : 0, { ...SHEET_SPRING, velocity: e.velocityY }));
      if (close) {
        scheduleOnRN(haptic);
        scheduleOnRN(onClosed);
      }
    },
    onFinalize: () => {
      'worklet';
      // Cancelled mid-drag (a call, the system took the touch): settle back open.
      if (dragging.get()) {
        dragging.set(false);
        scheduleOnRN(setLocked, false);
        sheetY.set(withSpring(0, SHEET_SPRING));
      }
    },
  });

  return {
    enabled,
    pan,
    hold,
    locked,
    /** For the scroll view: its native gesture (so both run together) and its offset. */
    onScrollGesture: (g: NativeGesture) => setScrollGesture((cur) => (cur?.handlerTag === g.handlerTag ? cur : g)),
    onScrollY: (y: number) => scrollY.set(y),
    scrollY,
  };
}
