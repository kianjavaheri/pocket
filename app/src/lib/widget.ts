import type { Track } from '@shared/types';
import { Platform } from 'react-native';

import { setWidgetData } from '../../modules/pocket-shared';
import { useLibrary } from '@/stores/library';
import { openTodoCount, useTodos } from '@/stores/todos';
import { monogram } from '@/theme';
import { openPointCount } from './points';

/** Newest export first: when the current version landed, not when notes/status last changed. */
export const exportedAt = (t: Track) => t.currentVersion?.createdAt ?? t.createdAt;

export function byNewestExport(tracks: Track[]): Track[] {
  return tracks.filter((t) => t.currentVersion).sort((a, b) => exportedAt(b) - exportedAt(a));
}

function snapshot() {
  const tracks = byNewestExport(useLibrary.getState().tracks)
    .slice(0, 4)
    .map((t) => {
      const { letter, tint } = monogram(t.title);
      return { id: t.id, title: t.title, letter, tint, version: t.currentVersion!.versionNumber, at: exportedAt(t) };
    });
  return { tracks, todos: openTodoCount(useTodos.getState().items) + openPointCount(useLibrary.getState()) };
}

/**
 * Keeps the Home Screen widget (targets/widget) in step with the library and to-dos while signed
 * in. Returns a stop function that also blanks the widget (signed out).
 */
export function startWidgetSync(): () => void {
  if (Platform.OS !== 'ios') return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = () => {
    // Until the to-dos are known, leave the last count up instead of writing 0.
    if (!useTodos.getState().loaded) return;
    clearTimeout(timer);
    timer = setTimeout(() => setWidgetData(JSON.stringify(snapshot())), 600);
  };
  const unsubLib = useLibrary.subscribe((s, prev) => {
    if (s.tracks !== prev.tracks) push();
  });
  const unsubTodos = useTodos.subscribe((s, prev) => {
    if (s.items !== prev.items || s.loaded !== prev.loaded) push();
  });
  // The count needs the to-do list, which otherwise only loads on the To-do tab.
  if (!useTodos.getState().loaded) void useTodos.getState().refresh();
  push();
  return () => {
    clearTimeout(timer);
    unsubLib();
    unsubTodos();
    setWidgetData('null');
  };
}
