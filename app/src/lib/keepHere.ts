// A song from the cloud kept only on this device: every version, its stems and notes are brought here first, and
// only when all of it is stored does the cloud copy go (to Recently deleted). Its places in collections stay.
import type { Note, Track, TrackVersion } from '@shared/types';

import { replaceInCollections, trackById, useLibrary } from '@/stores/library';
import { api } from './api';
import { local } from './localLibrary';
import { outbox, useOutbox } from './outbox';
import { fetchSource } from './zipFile';

type Taken = Awaited<ReturnType<typeof local.take>>;

/** `onProgress`: bytes so far. Resolves with each old song's new self, the song first. */
export async function keepHere(song: Track, signal: AbortSignal, onProgress: (sent: number, size: number) => void): Promise<{ from: string; taken: Taken }[]> {
  // What was typed offline has to be in it.
  outbox.flush();
  if (useOutbox.getState().waiting) throw new Error('Some changes are still on their way to the cloud. Try again in a moment.');
  const current = await api.track(song.id);
  const stems = useLibrary.getState().stems.filter((s) => s.parentId === song.id);
  const [versions, stemFiles] = await Promise.all([api.versions(song.id), stems.length ? api.stemFiles(song.id) : []]);
  const all: { track: Track; versions: TrackVersion[]; notes: Note[] }[] = await Promise.all(
    [current, ...stems].map(async (track, i) => ({ track, versions: i ? stemFiles.filter((f) => f.trackId === track.id) : versions, notes: await api.notes(track.id) })),
  );
  const parts = all.filter((s) => s.versions.length).map((s) => ({ ...s, versions: [...s.versions].sort((a, b) => a.versionNumber - b.versionNumber) }));
  const size = parts.reduce((n, s) => n + s.versions.reduce((m, v) => m + v.sizeBytes, 0), 0);
  let sent = 0;
  onProgress(0, size);

  const done: { from: string; taken: Taken }[] = [];
  const moved: string[] = [];
  try {
    for (const part of parts) {
      const got: { version: TrackVersion; source: Awaited<ReturnType<typeof fetchSource>>['source']; dispose(): void }[] = [];
      try {
        for (const version of part.versions) {
          const file = await fetchSource(version, signal);
          got.push({ version, ...file });
          if (file.source.size !== version.sizeBytes) throw new Error(`“${version.filename}” didn’t come in whole.`);
          onProgress((sent += version.sizeBytes), size);
        }
        signal.throwIfAborted?.();
        const song0 = done[0]?.taken;
        const taken = await local.take({ track: part.track, versions: got, notes: part.notes, cover: await coverOf(part.track) }, song0?.track.id ?? null, song0?.ids);
        done.push({ from: part.track.id, taken });
      } finally {
        got.forEach((g) => g.dispose());
      }
    }
    if (signal.aborted) throw new Error('Stopped');
    if (!done.length) throw new Error('This song has no file.');
    for (const { from, taken } of done) {
      await replaceInCollections(from, taken.track.id, taken.track);
      moved.push(from);
    }
    await api.deleteTrack(song.id);
  } catch (e) {
    // The song in the cloud is as it was; nothing half stays here.
    for (const { from, taken } of done) {
      if (moved.includes(from)) await replaceInCollections(taken.track.id, from).catch(() => {});
      await local.untake(taken.track.id);
    }
    if (moved.length) void useLibrary.getState().refresh();
    throw e;
  }
  return done;
}

async function coverOf(t: Track): Promise<{ body: Blob | Uint8Array; type: string } | null> {
  const url = t.coverUrl ?? trackById(t.id)?.coverUrl;
  if (!url) return null;
  const res = await fetch(url);
  if (!res.ok) throw new Error('The cover didn’t download.');
  const type = res.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg';
  return { body: new Uint8Array(await res.arrayBuffer()), type };
}
