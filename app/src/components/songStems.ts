// A song's stems at one of its versions (shared/stemVersions.ts says which go with which), and saying which version one
// was made for.
import { type StemAt, stemsAt, versionNamed } from '@shared/stemVersions';
import { type Track, type TrackVersion, versionTag } from '@shared/types';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';

import { api } from '@/lib/api';
import { useLive } from '@/lib/live';
import { trackById, useStems } from '@/stores/library';
import { keepVersion, persistVersionPatch } from '@/stores/player';
import { ui, useUi } from '@/stores/ui';

export type SongStem = StemAt<Track, TrackVersion, TrackVersion>;

/** Every file of a song's stems, by the song's id. Only asked for when one of them has more than its newest. */
const useFiles = create<Record<string, TrackVersion[] | undefined>>(() => ({}));

/** The stems of a song (null: it can't have any), each with all its files. */
export function useStemFiles(songId: string | null): { stem: Track; files: TrackVersion[] }[] {
  const stems = useStems(songId);
  const known = useFiles((s) => (songId ? s[songId] : undefined));
  const liveTick = useLive((s) => s.tick);
  const what = stems.some((t) => t.versionCount > 1) ? stems.map((t) => `${t.id}:${t.versionCount}:${t.currentVersion?.id}`).join() : '';
  useEffect(() => {
    if (!songId || !what) return;
    let alive = true;
    // Offline: the newest of each will do.
    api.stemFiles(songId).then((files) => alive && useFiles.setState({ [songId]: files }), () => {});
    return () => {
      alive = false;
    };
  }, [songId, what, liveTick]);
  return useMemo(
    () =>
      stems.map((stem) => {
        const now = stem.currentVersion;
        const all = known?.filter((f) => f.trackId === stem.id && f.id !== now?.id) ?? [];
        // The library's is the freshest.
        return { stem, files: now ? [now, ...all] : all };
      }),
    [stems, known],
  );
}

/** The stems that go with version `onId`, and the first version that has any. */
export const useStemsAt = (song: Track | undefined, versions: TrackVersion[], onId: string | undefined, stems: ReturnType<typeof useStemFiles>) => {
  const title = song?.title ?? '';
  return useMemo(() => stemsAt({ title, versions }, onId, stems), [title, versions, onId, stems]);
};

/** Says which version of the song a stem's file was made for. */
export async function setMadeFor({ stem, file }: SongStem, version: TrackVersion) {
  const songId = stem.parentId!;
  const show = (madeFor: string | null) => {
    const files = useFiles.getState()[songId];
    if (files) useFiles.setState({ [songId]: files.map((f) => (f.id === file.id ? { ...f, madeFor } : f)) });
    const now = trackById(stem.id)?.currentVersion;
    if (now?.id === file.id) keepVersion(stem.id, { ...now, madeFor });
  };
  show(version.id);
  if (await persistVersionPatch(stem.id, file.id, { madeFor: version.id })) return ui.toast(`${stem.title} goes with ${versionTag(version)} now`);
  show(file.madeFor ?? null);
  ui.toast('Could not save that.');
}

/** What a file added to the song as a stem was made for: what its name says, else the version that's on. */
export const madeForOf = (song: Track, versions: TrackVersion[], on: TrackVersion | undefined) => (filename: string) =>
  versionNamed(filename, { title: song.title, versions }) ? undefined : on?.id;

let open: { song: Track; versions: TrackVersion[]; on: TrackVersion | undefined } | null = null;
/** The song's page that's on screen says which version is on, for stems dropped on the window. */
export function useOpenVersion(song: Track | undefined, versions: TrackVersion[], on: TrackVersion | undefined) {
  useEffect(() => {
    const mine = !song || song.parentId ? null : { song, versions, on };
    if (mine) open = mine;
    return () => {
      if (open === mine) open = null;
    };
  }, [song, versions, on]);
}
/** Only with an older version on: otherwise files go by when they come in, as from the export folder. */
export function madeForOpen(): ((filename: string) => string | undefined) | undefined {
  if (!open?.on || useUi.getState().path !== `/track/${open.song.id}`) return undefined;
  const { song, versions, on } = open;
  return versions.some((v) => v.versionNumber > on!.versionNumber) ? madeForOf(song, versions, on) : undefined;
}
