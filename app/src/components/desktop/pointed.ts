// The song row under the mouse, for the keys that act on it (and that its menu shows).
import { modKey } from '@/lib/desktop';

export interface Pointed {
  open: () => void;
  /** In a tab of its own, without going there. */
  behind: () => void;
  play: () => void;
}

let now: Pointed | null = null;
/** Where the mouse was when the arrow keys took over. A list that scrolls under a still mouse isn't pointing. */
let left: string | null = null;
let mouse = '';
if (typeof window !== 'undefined')
  window.addEventListener(
    'pointermove',
    (e) => {
      mouse = `${e.screenX},${e.screenY}`;
      if (left !== null && mouse !== left) left = null;
    },
    { capture: true, passive: true },
  );
/** The arrow keys picked a song: Enter is for that one until the mouse moves. */
export const arrowed = () => void (left = mouse);
export const pointAt = (row: Pointed) => void (now = row);
/** (The next row may have been pointed at already.) */
export const pointAway = (row: Pointed) => void (now === row && (now = null));
export const pointedRow = () => (left === null ? now : null);

const mac = modKey === '⌘';
export const ROW_KEYS = { open: mac ? '↩' : 'Enter', behind: mac ? '⌘↩' : 'Ctrl+Enter', play: mac ? '⇧↩' : 'Shift+Enter' };

/** Enter opens it, ⌘Enter opens it behind this page, ⇧Enter plays it: the same as in the search bar (Palette.tsx). */
export function rowKey(e: KeyboardEvent, row: Pointed) {
  if (e.metaKey || e.ctrlKey) row.behind();
  else if (e.shiftKey) row.play();
  else row.open();
}
