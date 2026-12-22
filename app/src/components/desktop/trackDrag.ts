import type { Track } from '@shared/types';
import { create } from 'zustand';

import { leaveField } from './dom';
import { openTrackInGroup, openTrackInNewTab } from './tabs';

interface TrackDragState {
  track: Track | null;
  x: number;
  y: number;
  /** Group id currently under the pointer in the tab strip. */
  overGroup: string | null;
  /** Pointer is over the tab strip (outside a group). */
  overStrip: boolean;
}

export const useTrackDrag = create<TrackDragState>(() => ({
  track: null,
  x: 0,
  y: 0,
  overGroup: null,
  overStrip: false,
}));

let droppedRecently = false;
/** True briefly right after a track drag ends, so the row's click handler ignores the release. */
export const wasTrackDrag = () => droppedRecently;

function hitTest(x: number, y: number): { overGroup: string | null; overStrip: boolean } {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  const g = el?.closest<HTMLElement>('[data-group-id], [data-group-run]');
  const groupId = g?.dataset.groupId ?? g?.dataset.groupRun ?? null;
  if (groupId) return { overGroup: groupId, overStrip: false };
  const strip = el?.closest<HTMLElement>('[data-tab-strip]');
  return { overGroup: null, overStrip: !!strip };
}

/**
 * Pointer-driven drag from a library/playlist row to the tab bar (drop on a group to add the
 * track to that group, or on the strip to open it as a tab). Avoids HTML5 DnD so it never
 * conflicts with Tauri's native file drop.
 */
export function startTrackDrag(e: PointerEvent, track: Track) {
  if (e.button !== 0 || (e.target as HTMLElement).closest?.('[role="button"]')) return;
  // Prevent WebKit/browser from starting a native text-selection sweep as the user drags upward.
  e.preventDefault();
  leaveField();
  const startX = e.clientX;
  const startY = e.clientY;
  let active = false;

  const cleanup = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', onKey);
    if (active) {
      document.body.style.setProperty('user-select', '');
      document.body.style.setProperty('-webkit-user-select', '');
      document.body.style.setProperty('cursor', '');
      useTrackDrag.setState({ track: null, overGroup: null, overStrip: false });
    }
  };

  const move = (ev: PointerEvent) => {
    if (!active) {
      if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 6) return;
      active = true;
      window.getSelection()?.removeAllRanges();
      document.body.style.setProperty('user-select', 'none');
      document.body.style.setProperty('-webkit-user-select', 'none');
      document.body.style.setProperty('cursor', 'grabbing');
    }
    const hit = hitTest(ev.clientX, ev.clientY);
    useTrackDrag.setState({ track, x: ev.clientX, y: ev.clientY, ...hit });
  };

  const up = () => {
    if (active) {
      const { overGroup, overStrip } = useTrackDrag.getState();
      droppedRecently = true;
      setTimeout(() => (droppedRecently = false), 0);
      if (overGroup) openTrackInGroup(track.id, overGroup);
      else if (overStrip) openTrackInNewTab(track.id, false);
    }
    cleanup();
  };

  const cancel = () => cleanup();
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') cleanup();
  };

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', onKey);
}
