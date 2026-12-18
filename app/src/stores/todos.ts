import type { Note } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { useLive } from '@/lib/live';
import { ui } from './ui';

interface TodosState {
  items: Note[];
  loaded: boolean;
  refresh(): Promise<void>;
  setDone(note: Note, done: boolean): Promise<void>;
}

/** Every to-do across the library (open, plus ones finished in the last two weeks). */
export const useTodos = create<TodosState>((set, get) => ({
  items: [],
  loaded: false,
  async refresh() {
    try {
      set({ items: await api.todos(), loaded: true });
    } catch {
      set({ loaded: true }); // offline: keep what we have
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

// Another device changed something: refresh if we've loaded before.
useLive.subscribe((s, prev) => {
  if (s.tick !== prev.tick && useTodos.getState().loaded) void useTodos.getState().refresh();
});
