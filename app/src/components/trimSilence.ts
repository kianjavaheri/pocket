// Cutting the silence off both ends of a song with one button. The editor's own parts do the work, without opening it:
// the result is a new version, and the one it was made from stays.
import * as E from '@shared/edit';
import { stripAudioExt, type Track, type TrackVersion, versionTag } from '@shared/types';

import { api, ApiError } from '@/lib/api';
import { trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useTodos } from '@/stores/todos';
import { ui } from '@/stores/ui';
import { type UploadItem, useUploads } from '@/stores/uploads';
import { maker } from './editor/make';
import { channelsOf, letGo, LOUD_RATE, loudOf, openFromLibrary, type Source } from './editor/sources';
import { useTrimming } from './trimming';

/** Less than this (seconds) isn't worth a new file: every MP3 starts with a little. */
const LEAST = 0.06;

const seconds = (s: number) => (s < 10 ? s.toFixed(1) : String(Math.round(s)));

/** First and last thing that can be heard, in samples; null when nothing can. */
function heard(s: Source): [number, number] | null {
  const channels = channelsOf(s);
  if (channels.length) {
    const [part] = E.soundIn(channels, 0, s.frames, s.rate, { db: -60, room: 0.01 });
    return part ? [part[0] && E.zeroNear(channels, part[0], s.rate), part[1] === s.frames ? s.frames : E.zeroNear(channels, part[1], s.rate)] : null;
  }
  // iPhone: the sound itself isn't in memory, only how loud each hundredth of a second is.
  const loud = loudOf(s);
  const first = loud.findIndex((v) => v > 0);
  if (first < 0) return null;
  let last = loud.length - 1;
  while (!loud[last]) last--;
  const at = (slot: number) => Math.min(s.frames, Math.max(0, Math.round((slot / LOUD_RATE) * s.rate)));
  return [at(first - 1), at(last + 2)];
}

/** Resolves once the upload is done (also after a retry), or with null when it's taken off the list. */
function arrival(key: string, onFailed: () => void): Promise<UploadItem | null> {
  return new Promise((resolve) => {
    let seen = false;
    let failed = false;
    const look = () => {
      const item = useUploads.getState().items.find((i) => i.key === key);
      if (item) seen = true;
      if (item?.status === 'error' && !failed) onFailed();
      failed = item?.status === 'error';
      if (item?.status !== 'done' && (item || !seen)) return;
      stop();
      resolve(item ?? null);
    };
    const stop = useUploads.subscribe(look);
    look();
  });
}

/** Each version has its own notes; these are about the same music, so they go along. `by`: milliseconds. */
async function moveNotes(trackId: string, from: string, to: string, by: number, oldest: boolean) {
  const notes = (await api.notes(trackId)).filter((n) => (n.versionId ?? (oldest ? from : null)) === from);
  await Promise.all(notes.map((n) => api.updateNote(n.id, { versionId: to, atMs: Math.max(0, n.atMs + by), ...(n.endMs != null ? { endMs: Math.max(1, n.endMs + by) } : {}) })));
  if (notes.length && useTodos.getState().loaded) void useTodos.getState().refresh();
}

/** If the old one is on, the new one takes over at the same spot, playing or not. */
function swap(trackId: string, from: TrackVersion, to: TrackVersion, by: number) {
  const s = usePlayer.getState();
  const now = s.queue[s.index];
  if (s.elsewhere || now?.trackId !== trackId || now.version.id !== from.id) return;
  const at = (x: number) => Math.min(Math.max(0, x + by), (to.durationMs ?? Infinity) / 1000);
  const loop = s.loop?.trackId === trackId ? { ...s.loop, start: at(s.loop.start), end: at(s.loop.end) } : null;
  const pinned = trackById(trackId)?.currentVersion?.id !== to.id;
  const { from: list, shuffle, repeat, stayOnTrack, sped } = s;
  void s.take({ index: s.index, from: list, shuffle, repeat, stayOnTrack, sped, queue: s.queue.map((q, i) => (i === s.index ? { ...q, version: to, pinned } : q)), position: at(s.position), loop: loop && loop.end - loop.start > 0.25 ? loop : null }, s.playing);
}

let runs = 0;

export async function trimSilence(track: Track, version: TrackVersion) {
  if (useTrimming.getState().id) return;
  useTrimming.setState({ id: track.id });
  const free = () => useTrimming.setState({ id: null });
  let source: Source | null = null;
  try {
    source = await openFromLibrary(track, version);
    const part = heard(source);
    if (!part) return ui.toast('That’s silent all the way through.');
    const [from, to] = part;
    const cut = (source.frames - (to - from)) / source.rate;
    if (cut < LEAST) return ui.toast('No silence at the start or end.');
    const early = Math.round((from / source.rate) * 1000);
    const clip = { ...E.wholeClip(source), in: from, out: to };
    const edit: E.Edit = { ...E.EMPTY, clips: [clip], sources: [source.id] };
    const { file } = await maker()(edit, `${stripAudioExt(version.filename).replace(/ trimmed$/i, '')} trimmed`, () => {}, 'wav');
    letGo(source.id);
    source = null;

    const key = `trim:${track.id}:${++runs}`;
    const wasCurrent = trackById(track.id)?.currentVersion?.id;
    useUploads.getState().enqueue([{ ...file, key, quiet: true }], { trackId: track.id });
    const item = await arrival(key, () => {
      free();
      ui.toast('The trimmed version didn’t upload.');
    });
    if (!item) return;
    const made = (await api.versions(track.id)).find((v) => v.versionNumber === item.versionNumber);
    if (item.same || !made) return ui.toast(made ? `It’s already here, as ${versionTag(made)}.` : 'Trimmed.');
    // What was typed in for the old one also goes for this one.
    if (version.bpmManual || version.keyManual) await api.patchVersion(track.id, made.id, { ...(version.bpmManual ? { bpm: version.bpm } : {}), ...(version.keyManual ? { key: version.key } : {}) });
    // Trimming an older one doesn't make that the song.
    const { upsertTrack } = useLibrary.getState();
    if (wasCurrent && wasCurrent !== version.id) upsertTrack(await api.setCurrentVersion(track.id, wasCurrent));
    await moveNotes(track.id, version.id, made.id, -early, wasCurrent === version.id);
    swap(track.id, version, made, -early / 1000);
    useTrimming.setState((s) => ({ moved: s.moved + 1 }));
    ui.toast(`Cut ${seconds(cut)} s of silence. Saved as ${versionTag(made)}.`, {
      label: 'Undo',
      onPress: () =>
        void (async () => {
          try {
            await moveNotes(track.id, made.id, version.id, early, false);
            const back = await api.deleteVersion(track.id, made.id);
            if (back) upsertTrack(wasCurrent && back.currentVersion?.id !== wasCurrent ? await api.setCurrentVersion(track.id, wasCurrent) : back);
            swap(track.id, made, version, early / 1000);
            useTrimming.setState((s) => ({ moved: s.moved + 1 }));
          } catch (e) {
            ui.toast(e instanceof ApiError ? e.message : 'Couldn’t undo that.');
          }
        })(),
    });
  } catch (e) {
    ui.toast((e as Error).message || 'Couldn’t trim that.');
  } finally {
    if (source) letGo(source.id);
    free();
  }
}
