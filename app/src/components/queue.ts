// The queue on screen: adding to it, opening it, and what's in it. (How it plays: stores/queue.ts.)
import { useMemo } from 'react';
import { Platform } from 'react-native';

import { isPhoneBrowser } from '@/lib/device';
import { modKey } from '@/lib/desktop';
import { isLocalId } from '@/lib/localLibrary';
import { coming, waiting } from '@/stores/queue';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { openQueueSheet } from './QueueSheet';
import { useTabs } from './desktop/tabs';

/** A computer has room for it beside the page (desktop/QueuePanel.tsx); on a phone it's a sheet. */
const beside = Platform.OS === 'web' && !isPhoneBrowser;

export const queueKeys = modKey === '⌘' ? '⌥⌘B' : 'Ctrl+Alt+B';

export function openQueue() {
  if (beside) useTabs.setState({ queueOpen: true });
  else openQueueSheet();
}

export const toggleQueue = () => (beside ? useTabs.setState((s) => ({ queueOpen: !s.queueOpen })) : openQueue());

export function queueSongs(ids: string[]) {
  const p = usePlayer.getState();
  p.addToQueue(ids);
  // (Says so itself when another device plays, which doesn't have these.)
  if (p.elsewhere && ids.every(isLocalId)) return;
  const seen = beside && useTabs.getState().queueOpen;
  ui.toast(ids.length === 1 ? 'Added to queue' : `Added ${ids.length} songs to queue`, seen ? undefined : { label: 'Open', onPress: openQueue, brief: true });
}

export interface Upcoming {
  /** Stays with a song while it moves up. */
  key: string;
  trackId: string;
  /** Its place in the player's queue. */
  at: number;
}

/** What plays after this one, at most `max` of them: first the ones in the queue (`queued` of them), then the rest of the list. */
export function useUpcoming(max: number): { rows: Upcoming[]; queued: number; more: number } {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const repeat = usePlayer((s) => s.repeat);
  return useMemo(() => {
    const all = coming({ queue, index }, repeat);
    // A song can be in it twice: counted from the end, so what plays first doesn't rename the others.
    const seen = new Map<string, number>();
    const rows: Upcoming[] = [];
    for (let i = all.length - 1; i >= 0; i--) {
      const at = all[i]!;
      const { trackId } = queue[at]!;
      const n = (seen.get(trackId) ?? 0) + 1;
      seen.set(trackId, n);
      if (i < max) rows.push({ key: `${trackId}.${n}`, trackId, at });
    }
    return { rows: rows.reverse(), queued: Math.min(max, waiting({ queue, index })), more: Math.max(0, all.length - max) };
  }, [queue, index, repeat, max]);
}
