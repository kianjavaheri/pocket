import type { TrashItem } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { isLocalId, local } from '@/lib/localLibrary';

interface TrashState {
  /** Newest first. */
  items: TrashItem[];
  /** The cloud's part of the list has arrived. */
  loaded: boolean;
  error: string | null;
  refresh(): Promise<void>;
  drop(id: string): void;
  reset(): void;
}

const merge = (cloud: TrashItem[]) => [...cloud, ...local.trash()].sort((a, b) => b.deletedAt - a.deletedAt);

/** Recently deleted songs and versions, from the cloud and from this device. */
export const useTrash = create<TrashState>((set, get) => ({
  items: [],
  loaded: false,
  error: null,
  async refresh() {
    set({ items: merge(get().items.filter((i) => !isLocalId(i.id))) });
    try {
      set({ items: merge(await api.cloudTrash()), loaded: true, error: null });
    } catch (e) {
      set({ error: e instanceof ApiError ? e.message : 'Could not load this.' });
    }
  },
  drop: (id) => set({ items: get().items.filter((i) => i.id !== id) }),
  reset: () => set({ items: [], loaded: false, error: null }),
}));
