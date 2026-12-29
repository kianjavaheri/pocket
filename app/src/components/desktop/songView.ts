// Which view songs open in on a computer: Listen or Review. The switch in the live bar is for every tab, the one on
// a song's page only for the tab it's in.
import { create } from 'zustand';

import { kv } from '@/lib/storage';
import type { SongView } from '../ViewSwitch';
import { useTabs } from './tabs';

const KEY = 'pocket.songView';

const useEverywhere = create<{ view: SongView }>(() => ({ view: 'details' }));
void kv.get<SongView>(KEY).then((view) => {
  if (view === 'listen') useEverywhere.setState({ view });
});

/** The live bar's: all tabs without one of their own. */
export const useEverySongView = () => useEverywhere((s) => s.view);

const ofTab = (s: ReturnType<typeof useTabs.getState>) => s.tabs.find((t) => t.id === s.active)?.view;

/** What the tab you're in shows. */
export function useSongView(): SongView {
  const all = useEverywhere((s) => s.view);
  return useTabs(ofTab) ?? all;
}

/** Every tab, and what's opened from now on. */
export function setSongView(view: SongView) {
  useEverywhere.setState({ view });
  void kv.set(KEY, view);
  if (useTabs.getState().tabs.some((t) => t.view)) useTabs.setState((s) => ({ tabs: s.tabs.map((t) => ({ ...t, view: undefined })) }));
}

/** Only the tab you're in. Back to the same as the others, it goes along with them again. */
export function setTabView(view: SongView) {
  const own = view === useEverywhere.getState().view ? undefined : view;
  useTabs.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === s.active ? { ...t, view: own } : t)) }));
}
