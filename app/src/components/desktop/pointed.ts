// The song row under the mouse, for the keys that act on it (and that its menu shows).
import { modKey } from '@/lib/desktop';

export interface Pointed {
  open: () => void;
  /** In a tab of its own, without going there. */
  behind: () => void;
  play: () => void;
}

let now: Pointed | null = null;
export const pointAt = (row: Pointed) => void (now = row);
/** (The next row may have been pointed at already.) */
export const pointAway = (row: Pointed) => void (now === row && (now = null));
export const pointedRow = () => now;

const mac = modKey === '⌘';
export const ROW_KEYS = { open: mac ? '↩' : 'Enter', behind: mac ? '⌘↩' : 'Ctrl+Enter', play: mac ? '⇧↩' : 'Shift+Enter' };

/** Enter opens it, ⌘Enter opens it behind this page, ⇧Enter plays it: the same as in the search bar (Palette.tsx). */
export function rowKey(e: KeyboardEvent, row: Pointed) {
  if (e.metaKey || e.ctrlKey) row.behind();
  else if (e.shiftKey) row.play();
  else row.open();
}
