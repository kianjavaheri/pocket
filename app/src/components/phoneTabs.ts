import { router } from 'expo-router';
import type { SFSymbol } from 'expo-symbols';

import { pickAudio } from '@/lib/pick';
import { useUi } from '@/stores/ui';
import { addSongs } from './localSongs';
import { haptic } from './primitives';

/** The iPhone's tabs, whichever bar shows them. */
export const TABS: { name: '(library)' | 'collections' | 'profile'; href: '/' | '/collections' | '/profile'; label: string; icon: SFSymbol; iconSelected: SFSymbol }[] = [
  { name: '(library)', href: '/', label: 'Library', icon: 'waveform', iconSelected: 'waveform' },
  { name: 'collections', href: '/collections', label: 'Collections', icon: 'square.stack', iconSelected: 'square.stack.fill' },
  { name: 'profile', href: '/profile', label: 'Profile', icon: 'person', iconSelected: 'person.fill' },
];

export const tabOf = (path: string) => (path === '/profile' ? 'profile' : path.startsWith('/collections') ? 'collections' : '(library)');

/**
 * Pressing the tab you're on goes back to its first page (e.g. from a collection to the list).
 * (dismissTo: navigate would stack a second Library on top of To-do.)
 */
export function goToTab(name: string) {
  const tab = TABS.find((t) => t.name === name);
  if (!tab) return;
  if (tab.name === tabOf(useUi.getState().path)) router.dismissTo(tab.href);
  else router.navigate(tab.href);
}

/** The "+". */
export async function addAudio() {
  haptic();
  const sources = await pickAudio(true);
  addSongs(sources, () => goToTab('(library)'));
}
