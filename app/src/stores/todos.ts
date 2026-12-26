import type { Note } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { useLive } from '@/lib/live';
import { isLocalId, local } from '@/lib/localLibrary';
import { outbox } from '@/lib/outbox';
import { kv } from '@/lib/storage';
import { useAuth } from './auth';
import { ui } from './ui';

interface TodosState {
  items: Note[];
  /** The list is known (from the server, or as it was last time). */
  loaded: boolean;
  /** To-dos already looked at on this device; null until that's known. Only the ones that aren't show in the badge. */
  seen: Set<string> | null;
  refresh(): Promise<void>;
  /** Mark every to-do as read: clears the badge, the to-dos stay. */
  markSeen(): Promise<void>;
  setDone(note: Note, done: boolean): Promise<void>;
}

const cacheKey = (userId: string) => `pocket.todos.${userId}`;
const seenKey = (userId: string) => `pocket.todos.seen.${userId}`;
const MAX_SEEN = 3000;

/** The ones this person has seen, read from the device once. */
async function loadSeen(userId: string): Promise<Set<string>> {
  const saved = new Set((await kv.get<string[]>(seenKey(userId))) ?? []);
  const now = useTodos.getState().seen;
  if (now || useAuth.getState().user?.id !== userId) return now ?? saved;
  useTodos.setState({ seen: saved });
  return saved;
}

/** Cloud to-dos plus the ones on songs kept on this device. */
const withLocal = (cloud: Note[]) => [...cloud.filter((n) => !isLocalId(n.id)), ...local.todos()].sort((a, b) => b.createdAt - a.createdAt);

/** Every to-do across the library (open, plus ones finished in the last two weeks). */
export const useTodos = create<TodosState>((set, get) => ({
  items: [],
  loaded: false,
  seen: null,
  async refresh() {
    const userId = useAuth.getState().user?.id;
    if (!userId) return;
    const mine = () => useAuth.getState().user?.id === userId;
    if (!get().seen) void loadSeen(userId);
    if (!get().loaded) {
      const cached = await kv.get<Note[]>(cacheKey(userId));
      if (cached && mine() && !get().loaded) set({ items: withLocal(outbox.todos(cached)), loaded: true });
    }
    try {
      const cloud = await api.todos();
      if (!mine()) return;
      set({ items: withLocal(cloud), loaded: true });
      void kv.set(cacheKey(userId), cloud);
    } catch {
      // Offline: keep what we have. With nothing from before, `loaded` stays false, so it doesn't claim "All clear".
      if (mine()) set({ items: withLocal(outbox.shownTodos(get().items)) });
    }
  },
  async markSeen() {
    const userId = useAuth.getState().user?.id;
    if (!userId) return;
    const seen = get().seen ?? (await loadSeen(userId));
    if (useAuth.getState().user?.id !== userId || get().items.every((n) => seen.has(n.id))) return;
    const next = [...new Set([...seen, ...get().items.map((n) => n.id)])].slice(-MAX_SEEN);
    set({ seen: new Set(next) });
    void kv.set(seenKey(userId), next);
  },
  async setDone(note, done) {
    const swap = (n: Note) => set({ items: get().items.map((x) => (x.id === n.id ? n : x)) });
    swap({ ...note, doneAt: done ? Date.now() : null });
    try {
      swap(await api.updateNote(note.id, { done }));
    } catch (e) {
      swap(note);
      ui.toast(e instanceof ApiError ? e.message : 'Could not update.');
    }
  },
}));

export const openTodoCount = (items: Note[]) => items.filter((n) => n.doneAt == null).length;
/** Open to-dos added since the list was last opened or marked as read. */
export const unreadTodoCount = ({ items, seen }: TodosState) => (seen ? items.filter((n) => n.doneAt == null && !seen.has(n.id)).length : 0);

// Someone else signed in: their to-dos, not the last person's.
useAuth.subscribe((s, prev) => {
  if (s.user?.id !== prev.user?.id) useTodos.setState({ items: [], loaded: false, seen: null });
});

// Another device changed something: refresh if we've loaded before.
useLive.subscribe((s, prev) => {
  if (s.tick !== prev.tick && useTodos.getState().loaded) void useTodos.getState().refresh();
});
