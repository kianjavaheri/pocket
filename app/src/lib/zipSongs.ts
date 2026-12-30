// Songs with their stems as one zip: a song, a collection, or everything there is.
import { stemsAt } from '@shared/stemVersions';
import type { Track, TrackVersion } from '@shared/types';
import { extOf, namer, safeName, ZipWriter } from '@shared/zip';
import { create } from 'zustand';

import { trackById, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { api } from './api';
import { isLocalId } from './localLibrary';
import { fetchFile, openZip } from './zipFile';

/** One at a time. Null: nothing going on. */
export const useZip = create<{ name: string; done: number; total: number; stop: () => void } | null>(() => null);

const stemsOf = (id: string) => useLibrary.getState().stems.filter((s) => s.parentId === id);
export const hasStems = (id: string) => useLibrary.getState().stems.some((s) => s.parentId === id);

/** With the song's details written in, by the server. Those on this device are as they are. */
const urlOf = (t: Track, v: TrackVersion) => (isLocalId(t.id) ? v.url : `${v.url}&dl=${encodeURIComponent(v.filename)}`);

/** The stems that go with the song's current version. */
async function currentStems(song: Track) {
  const stems = stemsOf(song.id);
  if (!stems.length) return [];
  const [versions, files] = await Promise.all([api.versions(song.id), api.stemFiles(song.id)]);
  return stemsAt({ title: song.title, versions }, song.currentVersion?.id, stems.map((stem) => ({ stem, files: files.filter((f) => f.trackId === stem.id) }))).list;
}

/**
 * Asks where, then writes the zip. `numbered`: the order means something (a collection), so the names begin
 * with it. Songs with stems get a folder.
 */
export async function zipSongs(name: string, ids: string[], numbered = false): Promise<void> {
  if (useZip.getState()) return ui.toast('Another zip is still being made.');
  const stop = new AbortController();
  // Set right away, so two quick presses don't start two.
  useZip.setState({ name, done: 0, total: ids.length, stop: () => stop.abort() }, true);
  let target: Awaited<ReturnType<typeof openZip>> = null;
  const missed: string[] = [];
  try {
    target = await openZip(`${safeName(name)}.zip`);
    if (!target) return;
    const to = target;
    const zip = new ZipWriter();
    const next = namer();
    const add = async (path: string, t: Track, v: TrackVersion) => {
      const got = await fetchFile(urlOf(t, v), stop.signal);
      try {
        stop.signal.throwIfAborted?.();
        await to.write(zip.file(path, got.size, got.crc, v.createdAt));
        await to.write(got.body);
      } finally {
        got.dispose();
      }
    };
    const digits = Math.max(2, String(ids.length).length);
    for (const [i, id] of ids.entries()) {
      await useLibrary.getState().ensureFresh(); // signed URLs expire
      if (stop.signal.aborted) throw new Error('stopped');
      const song = trackById(id);
      const v = song?.currentVersion;
      if (song && v?.url) {
        const title = `${numbered ? `${String(i + 1).padStart(digits, '0')} ` : ''}${safeName(song.title)}`;
        const stems = await currentStems(song);
        const dir = stems.length ? `${next(title)}/` : '';
        await add(dir ? `${dir}${safeName(song.title)}${extOf(v.filename)}` : next(title, extOf(v.filename)), song, v);
        const inDir = namer();
        for (const { stem, file } of stems) await add(`${dir}Stems/${inDir(safeName(stem.title), extOf(file.filename))}`, stem, file);
      } else missed.push(song?.title ?? 'A song');
      useZip.setState({ done: i + 1 });
    }
    if (missed.length === ids.length) throw new Error('None of these songs can be downloaded here.');
    await to.write(zip.end());
    useZip.setState(null, true);
    await to.done();
    ui.toast(missed.length ? `“${name}” is saved, without ${missed.length === 1 ? `“${missed[0]}”` : `${missed.length} songs`} that ${missed.length === 1 ? 'isn’t' : 'aren’t'} in the cloud` : `Saved “${name}” as a zip`);
  } catch (e) {
    await target?.cancel();
    if (!stop.signal.aborted) ui.toast((e as Error).message || 'The zip couldn’t be made.');
    console.warn('zip', e);
  } finally {
    useZip.setState(null, true);
  }
}
