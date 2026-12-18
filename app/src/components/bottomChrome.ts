import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePlayer } from '@/stores/player';

/** Geometry of the floating iPhone tab bar (GlassTabBar), shared so screens can pad for it. */
export const TAB_BAR_H = 62;
/** Now-playing bar: a fat rounded rectangle (not a capsule), like Rerack's. */
export const NOW_PLAYING_H = 60;
/** Matches the system tab bar's side margins and its gap above the bar (measured on device). */
export const CHROME_SIDE = 18;
export const CHROME_GAP = 10;
export const bottomOffset = (inset: number) => Math.max(inset - 12, 12);

/** Bottom padding a scrolling screen needs so its last row clears the floating chrome. */
export function useBottomChrome() {
  const insets = useSafeAreaInsets();
  const hasPlayer = usePlayer((s) => s.queue.length > 0);
  return bottomOffset(insets.bottom) + TAB_BAR_H + (hasPlayer ? NOW_PLAYING_H + CHROME_GAP : 0) + 16;
}
