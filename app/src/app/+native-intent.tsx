import { playFromOutside } from '@/lib/remoteActions';
import { closeTrackSheetIfOpen } from '@/components/TrackSheet';
import { useUi } from '@/stores/ui';

/**
 * Deep links from the widget, Siri and the Control Center button:
 *   pocket://play/latest   play the newest export
 *   pocket://play/<id>     play that track
 *   pocket://todo          open the To-do tab
 * Playing doesn't navigate: stay wherever the app already was.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  try {
    const play = /(?:^|\/)play\/([^/?#]+)/.exec(path);
    if (play) {
      void playFromOutside(decodeURIComponent(play[1]!));
      return initial ? '/' : useUi.getState().path || '/';
    }
    if (/(?:^|\/)todo\/?(?:[?#]|$)/.test(path)) {
      // The to-do list opens underneath these.
      useUi.getState().close();
      closeTrackSheetIfOpen();
      return '/todo';
    }
    return path;
  } catch {
    return '/';
  }
}
