// What a song does in a list on a computer, as a row or as a cover: a click picks it, a double-click plays it.
import type { Track } from '@shared/types';
import { router } from 'expo-router';
import { SquareArrowOutUpRight, SquarePlus } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';

import { openTrackActions } from '@/components/actions';
import { explainAway } from '@/components/localSongs';
import { isPhoneBrowser } from '@/lib/device';
import { usePlayer } from '@/stores/player';
import { type SheetAction, useUi } from '@/stores/ui';
import { colors } from '@/theme';
import { dom } from './dom';
import { type Pointed, pointAt, pointAway, ROW_KEYS } from './pointed';
import { openTrackInNewTab } from './tabs';
import { startTrackDrag, wasTrackDrag } from './trackDrag';

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

/** What can be done with a song here. Played, the rest of the list comes after it. */
export const rowOf = (list: Track[], index: number): Pointed => {
  const { id, onlyOn } = list[index]!;
  if (onlyOn) {
    const why = () => explainAway(list[index]!);
    return { open: why, behind: why, play: why };
  }
  return {
    open: () => router.push(`/track/${id}`),
    behind: () => openTrackInNewTab(id, false),
    play: () => void usePlayer.getState().playTracks(list.map((t) => t.id), index, useUi.getState().path),
  };
};

export interface SongItemProps {
  track: Track;
  index: number;
  list: Track[];
  extra?: SheetAction[];
  /** Set when rows can be dragged into another order. */
  onGap?: (id: string, gap: number) => void;
  selected: boolean;
  selecting: boolean;
  onSelect: (id: string, range: boolean) => void;
  onRange?: (id: string) => void;
  /** Set when this one is one of several picked songs: right-click acts on all of them. */
  onBulkMenu?: () => void;
}

export function useSongItem({ track, index, list, extra, onGap, selected, selecting, onSelect, onRange, onBulkMenu }: SongItemProps) {
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);
  const [hover, setHover] = useState(false);
  const it = useMemo(() => rowOf(list, index), [list, index]);
  const away = !!track.onlyOn;
  const { open, behind, play } = it;
  useEffect(() => {
    if (!hover || selecting) return;
    pointAt(it);
    return () => pointAway(it);
  }, [hover, selecting, it]);
  const menu = () =>
    away ? openTrackActions(track, { extra }) :
    openTrackActions(track, {
      withPlay: true,
      play: { onPress: play, keys: ROW_KEYS.play },
      extra: [
        { label: 'Open', icon: <SquareArrowOutUpRight {...ic} />, onPress: open, keys: ROW_KEYS.open },
        ...(isPhoneBrowser ? [] : [{ label: 'Open in background tab', icon: <SquarePlus {...ic} />, onPress: behind, keys: ROW_KEYS.behind }]),
        ...(extra ?? []),
      ],
    });

  const events = dom({
    // Like Spotify: click picks, double-click plays, ⌘-click opens it in a tab behind this page (Enter or the menu's Open goes there).
    // Dragging a row to the tab bar drops it into a group (or onto the strip as a tab).
    // In select mode every click ticks the song (shift for a range).
    onClick: (e: MouseEvent) => {
      if (wasTrackDrag()) return;
      if (selecting) {
        if (e.shiftKey) window.getSelection()?.removeAllRanges();
        onSelect(track.id, e.shiftKey);
      } else if (isPhoneBrowser) {
        // As in the app: a tap plays, and one on the song that's on opens it.
        if (isCurrent) open();
        else play();
      } else if (e.detail === 2) play();
      else if (e.detail === 1) {
        if (e.shiftKey && onRange) {
          window.getSelection()?.removeAllRanges();
          onRange(track.id);
        } else if (e.metaKey || e.ctrlKey) behind();
        else onSelect(track.id, false);
      }
    },
    onPointerDown: (e: PointerEvent) => {
      if (!selecting && !isPhoneBrowser) startTrackDrag(e, track, onGap && ((gap) => onGap(track.id, gap)));
    },
    onAuxClick: (e: MouseEvent) => e.button === 1 && behind(),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      if (onBulkMenu) onBulkMenu();
      else menu();
    },
    onMouseEnter: () => setHover(!isPhoneBrowser),
    onMouseLeave: () => setHover(false),
    // A row, not a button: it holds buttons of its own (play, options), and buttons can't nest.
    role: 'row',
    'aria-label': track.title,
    'aria-selected': selecting ? selected : undefined,
    dataSet: onGap ? { orderRow: index } : undefined,
  });
  return { events, hover, isCurrent, playing, away, play, menu };
}
