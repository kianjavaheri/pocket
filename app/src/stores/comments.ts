// What people write on the links you share: a list with what's new in it, and word of a new one the moment it's there.
import type { FromHub } from '@shared/devices';
import type { Note } from '@shared/types';
import { router } from 'expo-router';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { useLive } from '@/lib/live';
import { notify } from '@/lib/notify';
import { useAuth } from './auth';
import { useTodos } from './todos';
import { ui, useUi } from './ui';

interface CommentsState {
  items: Note[];
  /** The conversations they're in, with what you said back. */
  threads: Note[];
  seenAt: number;
  loaded: boolean;
  refresh(): Promise<void>;
  /** All of them were on the screen. */
  markSeen(): void;
  /** You said something back. */
  answered(note: Note): void;
  setTodo(note: Note, todo: boolean): Promise<void>;
}

export const useComments = create<CommentsState>((set, get) => ({
  items: [],
  threads: [],
  seenAt: 0,
  loaded: false,
  async refresh() {
    const user = useAuth.getState().user?.id;
    if (!user) return;
    try {
      const { items, threads = items, seenAt } = await api.comments();
      if (useAuth.getState().user?.id === user) set({ items, threads, seenAt: Math.max(seenAt, get().seenAt), loaded: true });
    } catch {
      // Offline: what's here stays.
    }
  },
  markSeen() {
    const at = get().items[0]?.createdAt ?? 0;
    if (at <= get().seenAt) return;
    set({ seenAt: at });
    api.commentsSeen(at).catch(() => {});
  },
  answered(note) {
    set({ threads: [...get().threads.filter((n) => n.id !== note.id), note] });
  },
  async setTodo(note, todo) {
    const show = (n: Note) => set({ threads: get().threads.map((x) => (x.id === n.id ? n : x)) });
    const kind = todo ? 'todo' : 'comment';
    show({ ...note, kind });
    try {
      await api.updateNote(note.id, { kind });
      void useTodos.getState().refresh();
    } catch (e) {
      show(note);
      ui.toast(e instanceof ApiError ? e.message : 'Could not update.');
    }
  },
}));

export const newComments = (s: CommentsState) => s.items.filter((n) => n.createdAt > s.seenAt).length;

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function commentCame(m: Extract<FromHub, { type: 'comment' }>) {
  void useComments.getState().refresh();
  const title = `${m.name} on “${short(m.title, 40)}”`;
  if (useUi.getState().path !== '/comments') ui.toast(`${title}: ${short(m.text, 70)}`, { label: 'Show', onPress: () => router.push('/comments') });
  void notify(title, short(m.text, 200));
}

useAuth.subscribe((s, prev) => {
  if (s.user?.id === prev.user?.id) return;
  useComments.setState({ items: [], threads: [], seenAt: 0, loaded: false });
  if (s.user) void useComments.getState().refresh();
});
// Another device changed something: maybe it looked at them.
useLive.subscribe((s, prev) => {
  if (s.tick !== prev.tick) void useComments.getState().refresh();
});
