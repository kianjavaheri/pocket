import { takePendingAction } from '../../modules/pocket-shared';
import { useAuth } from '@/stores/auth';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { byNewestExport } from './widget';

let lastLatest = 0;

function libraryReady(): Promise<boolean> {
  if (useLibrary.getState().loaded) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      unsub();
      resolve(false);
    }, 15000);
    const unsub = useLibrary.subscribe((s) => {
      if (!s.loaded) return;
      clearTimeout(timeout);
      unsub();
      resolve(true);
    });
  });
}

/** Opening the app starts a refresh; give it a moment to bring in an export from another device. */
async function freshLibrary() {
  if (Date.now() - useLibrary.getState().lastSync < 5000) return;
  await Promise.race([useLibrary.getState().refresh(), new Promise((r) => setTimeout(r, 4000))]);
}

/**
 * Plays a track from outside the app: the widget (pocket://play/<id>) or Siri / the Control Center
 * button ("latest"). The queue runs newest export first, so playback carries on down the list.
 */
export async function playFromOutside(target: string) {
  if (target === 'latest') {
    // Siri leaves a note *and* sends the deep link; whichever lands first wins.
    takePendingAction();
    if (Date.now() - lastLatest < 4000) return;
    lastLatest = Date.now();
  }
  if (useAuth.getState().status === 'loading') {
    await new Promise<void>((resolve) => {
      const unsub = useAuth.subscribe((s) => {
        if (s.status === 'loading') return;
        unsub();
        resolve();
      });
    });
  }
  if (useAuth.getState().status !== 'signedIn' || !(await libraryReady())) return;
  if (target === 'latest') await freshLibrary();
  const ids = byNewestExport(useLibrary.getState().tracks).map((t) => t.id);
  const start = target === 'latest' ? 0 : ids.indexOf(target);
  if (start < 0) return;
  await usePlayer.getState().playTracks(ids, start);
}

/** A Siri shortcut that launched the app before JS was listening for deep links. */
export function runPendingAction() {
  if (takePendingAction() === 'playLatest') void playFromOutside('latest');
}
