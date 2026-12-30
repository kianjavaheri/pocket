// Export folders of the account's computers, to look through here. They're sent by the desktop app (lib/exportWatcher.web.ts).
import type { FolderMap } from '@shared/types';
import { create } from 'zustand';

import { api } from '@/lib/api';
import { kv } from '@/lib/storage';
import { useAuth } from './auth';

interface FoldersState {
  maps: FolderMap[];
  loaded: boolean;
  refresh(): Promise<void>;
}
const cacheKey = (userId: string) => `pocket.folders.${userId}`;

export const useFolders = create<FoldersState>((set, get) => ({
  maps: [],
  loaded: false,
  async refresh() {
    const user = useAuth.getState().user?.id;
    if (!user) return;
    const mine = () => useAuth.getState().user?.id === user;
    if (!get().loaded) {
      const saved = await kv.get<FolderMap[]>(cacheKey(user));
      if (saved && mine() && !get().loaded) set({ maps: saved, loaded: true });
    }
    try {
      const maps = await api.folders();
      if (!mine()) return;
      set({ maps, loaded: true });
      void kv.set(cacheKey(user), maps);
    } catch {
      // Offline: as it was.
    }
  },
}));

useAuth.subscribe((s, prev) => {
  if (s.user?.id !== prev.user?.id) useFolders.setState({ maps: [], loaded: false });
});
