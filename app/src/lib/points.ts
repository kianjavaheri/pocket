// The bullet points of songs that are to-dos. They live in the song's own notes (`- [ ] …`, see readPoint in
// shared/types.ts), so the list is made from the library and needs nothing of its own.
import { bulletsToNotes, generalNotes, notesToBullets, readPoint, type Track, writePoint } from '@shared/types';

import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { api, ApiError } from './api';

export interface TodoPoint {
  key: string;
  trackId: string;
  /** Which of the song's points it is. */
  index: number;
  text: string;
  done: boolean;
}

const known = new WeakMap<Track, TodoPoint[]>();
/** A song's points that are to-dos, finished ones too. */
export function pointsOf(t: Track): TodoPoint[] {
  let list = known.get(t);
  if (!list) {
    const { bullets } = generalNotes(t);
    list = /\[[ xX]\]/.test(bullets)
      ? notesToBullets(bullets).flatMap((raw, index) => {
          const { text, todo, done } = readPoint(raw);
          return todo && text.trim() ? [{ key: `${t.id} ${index} ${text}`, trackId: t.id, index, text, done }] : [];
        })
      : [];
    known.set(t, list);
  }
  return list;
}

export const openPointCount = ({ tracks, stems }: { tracks: Track[]; stems: Track[] }) => [tracks, stems].reduce((n, list) => list.reduce((m, t) => m + pointsOf(t).filter((p) => !p.done).length, n), 0);

export async function setPointDone(track: Track, point: TodoPoint, done: boolean) {
  const all = notesToBullets(generalNotes(track).bullets);
  // Moved by an edit somewhere else: find it by what it says.
  const says = (raw: string | undefined) => raw !== undefined && readPoint(raw).todo && readPoint(raw).text === point.text;
  const i = says(all[point.index]) ? point.index : all.findIndex(says);
  if (i < 0) return;
  const notesBullets = bulletsToNotes(all.map((raw, j) => (j === i ? writePoint({ text: point.text, todo: true, done }) : raw)));
  const { upsertTrack } = useLibrary.getState();
  const saving = api.updateTrack(track.id, { notesBullets });
  upsertTrack({ ...track, notesBullets });
  try {
    upsertTrack(await saving);
  } catch (e) {
    upsertTrack(track);
    ui.toast(e instanceof ApiError ? e.message : 'Could not update.');
  }
}
