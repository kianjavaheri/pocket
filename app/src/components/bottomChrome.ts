import { createContext, use } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePlayer } from '@/stores/player';
import { useTabBarStyle } from './tabBarStyle';

/** Geometry of the floating iPhone tab bar (GlassTabBar), shared so screens can pad for it. */
export const TAB_BAR_H = 62;
/** The live bar (LiveBar.tsx), wider than the tab bar. */
export const NOW_PLAYING_H = 62;
export const LIVE_SIDE = 8;
/** The plain tab bar (NavBar.tsx), above the home indicator's space. */
export const NAV_H = 60;
/** Matches the system tab bar's side margins and its gap above the bar (measured on device). */
export const CHROME_SIDE = 18;
export const CHROME_GAP = 10;
export const bottomOffset = (inset: number) => Math.max(inset - 12, 12);

/**
 * The phone's own bottom inset, read above the tabs. Inside the system tab bar's screens iOS adds the
 * bar's height to the inset, which would count the bar twice.
 */
export const ChromeInset = createContext<number | null>(null);

/** Bottom padding a scrolling screen needs so its last row clears the floating chrome. */
export function useBottomChrome() {
  const insets = useSafeAreaInsets();
  const inset = use(ChromeInset) ?? insets.bottom;
  const hasPlayer = usePlayer((s) => s.queue.length > 0);
  const plain = useTabBarStyle((s) => s.style === 'simple');
  if (plain) return inset + NAV_H + (hasPlayer ? NOW_PLAYING_H : 0) + 20;
  return bottomOffset(inset) + TAB_BAR_H + (hasPlayer ? NOW_PLAYING_H + CHROME_GAP : 0) + 16;
}
