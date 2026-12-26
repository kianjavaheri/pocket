import { create } from 'zustand';

import { kv } from '@/lib/storage';

/**
 * Which iPhone tab bar to draw. "glass" is our own Liquid Glass bar; "native" is the system
 * UITabBar (with the "+" as an iOS 27 prominent tab). Switchable in Settings so both can be compared
 * on a real device without a rebuild.
 */
export type TabBarStyle = 'glass' | 'native';

const KEY = 'pocket.tabBarStyle';

export const useTabBarStyle = create<{ style: TabBarStyle; set(s: TabBarStyle): void }>((set) => ({
  style: 'glass',
  set(style) {
    set({ style });
    void kv.set(KEY, style);
  },
}));

void kv.get<TabBarStyle>(KEY).then((s) => {
  if (s) useTabBarStyle.setState({ style: s });
});
