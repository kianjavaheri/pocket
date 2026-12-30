// Setting where bar 1 starts, on the waveform itself: which file it's for, and where the line is now.
import { gridOf, NO_BARS } from '@shared/bars';
import type { TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { soundStartOf } from '@/lib/soundStart';
import { persistVersionPatch } from '@/stores/player';
import { ui } from '@/stores/ui';
import { useBarsShown } from './barsShown';

interface BarOneState {
  /** The version that's on a waveform now (only there it can be done like this). */
  shown: string | null;
  /** The one it's being set for. */
  id: string | null;
  /** Seconds. */
  at: number;
  /** Goes up when the line is put somewhere it may not be seen: the waveform goes there. */
  put: number;
  finding: boolean;
  saving: boolean;
}
export const useBarOne = create<BarOneState>(() => ({ shown: null, id: null, at: 0, put: 0, finding: false, saving: false }));

const ms = (s: number) => Math.round(s * 1000) / 1000;

export const moveBarOne = (at: number) => useBarOne.setState({ at: ms(at) });
/** Out of sight, perhaps. */
export const putBarOne = (at: number) => useBarOne.setState((s) => ({ at: ms(at), put: s.put + 1 }));
export const cancelBarOne = () => useBarOne.setState({ id: null, finding: false, saving: false });

/** With bars already there it starts from those, else from where the sound does. */
export function openBarOne(v: TrackVersion) {
  const now = v.bars?.startMs;
  useBarOne.setState((s) => ({ id: v.id, at: ms((now ?? 0) / 1000), put: s.put + 1, saving: false, finding: false }));
  if (now == null) void findSound(v, true);
}

export async function findSound(v: TrackVersion, quiet = false) {
  const { put } = useBarOne.getState();
  const from = useBarOne.getState().at;
  useBarOne.setState({ finding: true });
  const at = await soundStartOf({ id: v.id, url: v.url, filename: v.filename }).catch(() => undefined);
  const s = useBarOne.getState();
  if (s.id !== v.id) return;
  useBarOne.setState({ finding: false });
  // Moved by hand meanwhile: that's where it stays.
  if (s.put !== put || s.at !== from) return;
  if (at != null) putBarOne(at);
  else if (!quiet) ui.toast(at === null ? 'That’s silent all the way through.' : 'Couldn’t read the sound of this song.');
}

/** What the bars would be. */
export const barsFrom = (v: TrackVersion, at: number) => gridOf({ ...v, bars: { ...(v.bars ?? NO_BARS), startMs: at * 1000 } });

export async function saveBarOne(trackId: string, v: TrackVersion, onChanged?: (v: TrackVersion) => void) {
  const { at, saving } = useBarOne.getState();
  if (saving) return;
  useBarOne.setState({ saving: true });
  const next = await persistVersionPatch(trackId, v.id, { bars: { ...(v.bars ?? NO_BARS), startMs: Math.round(at * 1000), manual: true } });
  if (!next) {
    useBarOne.setState({ saving: false });
    return ui.toast('Could not save.');
  }
  onChanged?.(next);
  if (!useBarsShown.getState().on) useBarsShown.getState().toggle();
  if (useBarOne.getState().id === v.id) cancelBarOne();
}
