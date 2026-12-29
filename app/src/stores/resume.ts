// Opens Pocket where you left off: the last song, paused at the same second, with what was queued after it.
import type { TrackVersion } from '@shared/types';
import { AppState, Platform } from 'react-native';

import { api } from '@/lib/api';
import { kv } from '@/lib/storage';
import { trackById, useLibrary } from './library';
import { type Loop, type QueueItem, usePlayer } from './player';

/** The queue only changes now and then; the spot changes all the time, so it's kept apart. */
interface SavedQueue {
  /** `version`: a mix picked by hand. The others play whatever is newest. */
  items: { trackId: string; version?: TrackVersion; at?: number; added?: boolean }[];
  from?: string | null;
}
interface SavedSpot {
  trackId: string;
  index: number;
  position: number;
  duration: number;
  loop: Loop | null;
}

/** How often the spot is written while playing. The browser's storage is instant; the phone's is a file. */
const EVERY_MS = Platform.OS === 'web' ? 200 : 1000;
const queueKey = (userId: string) => `pocket.resume.queue.${userId}`;
const spotKey = (userId: string) => `pocket.resume.spot.${userId}`;

const write = (key: string, value: unknown) => void kv.set(key, value).catch(() => {}); // Storage full: it just won't resume.

let savedAt = 0;
function saveSpot() {
  const { userId } = useLibrary.getState();
  const { queue, index, position, duration, loop } = usePlayer.getState();
  const item = queue[index];
  if (!userId || !item) return;
  savedAt = Date.now();
  write(spotKey(userId), { trackId: item.trackId, index, position, duration, loop } satisfies SavedSpot);
}

usePlayer.subscribe((s, prev) => {
  const { userId } = useLibrary.getState();
  if (!userId) return;
  if (!s.queue.length) {
    // Signed out, or the song was deleted.
    if (prev.queue.length) for (const key of [queueKey(userId), spotKey(userId)]) void kv.remove(key).catch(() => {});
    return;
  }
  if (s.queue !== prev.queue || s.from !== prev.from) write(queueKey(userId), { items: s.queue.map(({ trackId, version, pinned, at, added }) => ({ trackId, at, added, ...(pinned ? { version } : {}) })), from: s.from } satisfies SavedQueue);
  const moved = s.position !== prev.position || s.duration !== prev.duration;
  const now = s.queue !== prev.queue || s.index !== prev.index || s.playing !== prev.playing || s.loop !== prev.loop;
  // While paused every change is a seek, and there may not be another one to catch up with.
  if (now || (moved && (!s.playing || Date.now() - savedAt >= EVERY_MS))) saveSpot();
});

// Leaving: the last moment before it may be closed.
AppState.addEventListener('change', (state) => {
  if (state !== 'active') saveSpot();
});

let done: string | null = null;
async function resume(userId: string) {
  const [saved, spot] = await Promise.all([kv.get<SavedQueue>(queueKey(userId)), kv.get<SavedSpot>(spotKey(userId))]);
  // Something was started meanwhile (a widget, a quick tap), or it's another account now.
  if (!saved || !spot || usePlayer.getState().queue.length || useLibrary.getState().userId !== userId) return;
  const queue: QueueItem[] = [];
  let index = -1;
  saved.items.forEach(({ trackId, version, at, added }, i) => {
    const current = trackById(trackId)?.currentVersion;
    if (!current) return; // deleted since
    if (i === spot.index && trackId === spot.trackId) index = queue.length;
    queue.push({ trackId, at, added, ...(version && version.id !== current.id ? { version, pinned: true } : { version: current }) });
  });
  if (index < 0) return;
  usePlayer.getState().restore(queue, index, spot.position, spot.duration, spot.loop, saved.from);

  // A mix picked by hand was kept as it was then; its link has expired by now.
  for (const id of new Set(queue.filter((q) => q.pinned).map((q) => q.trackId))) {
    const list = await api.versions(id).catch(() => null);
    if (list) usePlayer.setState((s) => ({ queue: s.queue.map((q) => (q.pinned && q.trackId === id ? { ...q, version: list.find((v) => v.id === q.version.id) ?? q.version } : q)) }));
  }
}

// As soon as the songs are there (the copy on this device is enough, so it works offline too).
const start = () => {
  const { userId, tracks } = useLibrary.getState();
  if (!userId) done = null;
  else if (done !== userId && tracks.length) {
    done = userId;
    void resume(userId);
  }
};
useLibrary.subscribe(start);
start();
