// Changing your name changes it on the songs you produced. The server does that for songs in the cloud
// (api/src/lib/producers.ts); this does it for the ones kept on this device, wherever the name was changed.
import { renameProducer, type Track } from '@shared/types';

import { api } from '@/lib/api';
import { isLocalId } from '@/lib/localLibrary';
import { useAuth } from './auth';
import { useLibrary } from './library';

useAuth.subscribe(({ user }, { user: was }) => {
  if (user && user.id === was?.id && user.displayName !== was.displayName) void follow(user.id, was.displayName, user.displayName);
});

async function follow(userId: string, from: string, to: string) {
  await libraryOf(userId);
  const lib = useLibrary.getState();
  const here = [...lib.tracks, ...lib.stems].filter((t) => isLocalId(t.id));
  for (const t of here) {
    const producer = renameProducer(t, from, to);
    if (producer) await api.updateTrack(t.id, { producer }).then(lib.upsertTrack, () => {});
  }
  // Shown right away; the server's own answer follows.
  const renamed = (ts: Track[]) =>
    ts.map((t) => {
      const producer = renameProducer(t, from, to);
      return producer ? { ...t, producer } : t;
    });
  useLibrary.setState((s) => ({ tracks: renamed(s.tracks), stems: renamed(s.stems) }));
  await lib.refresh();
}

/** At launch the new name can arrive before the songs are read from disk. */
const libraryOf = (userId: string) =>
  new Promise<void>((done) => {
    if (useLibrary.getState().userId === userId) return done();
    const stop = useLibrary.subscribe((s) => {
      if (s.userId !== userId) return;
      stop();
      done();
    });
  });
