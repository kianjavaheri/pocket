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
  refresh(): Promise<void>;
  setDone(note: Note, done: boolean): Promise<void>;
}

const cacheKey = (userId: string) => `pocket.todos.${userId}`;
/** Cloud to-dos plus the ones on songs kept on this device. */
const withLocal = (cloud: Note[]) => [...cloud.filter((n) => !isLocalId(n.id)), ...local.todos()].sort((a, b) => b.createdAt - a.createdAt);

/** Every to-do across the library (open, plus ones finished in the last two weeks). */
export const useTodos = create<TodosState>((set, get) => ({
  items: [],
  loaded: false,
  async refresh() {
    const userId = useAuth.getState().user?.id;
    if (!userId) return;
    const mine = () => useAuth.getState().user?.id === userId;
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

// Someone else signed in: their to-dos, not the last person's.
useAuth.subscribe((s, prev) => {
  if (s.user?.id !== prev.user?.id) useTodos.setState({ items: [], loaded: false });
});

// Another device changed something: refresh if we've loaded before.
useLive.subscribe((s, prev) => {
  if (s.tick !== prev.tick && useTodos.getState().loaded) void useTodos.getState().refresh();
});
