// iPhone: hand a song's file to the share sheet (AirDrop, Save to Files, Messages…), with the song's
// details written into it by the server.
import type { Track } from '@shared/types';
import { Directory, File, Paths } from 'expo-file-system';
import { Share } from 'react-native';

import { trackById, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { isLocalId } from './localLibrary';
import type { UploadSource } from './source';

export const canSaveMany = false;

/** Resolves with how many were handed over (just the first song: the share sheet takes one file at a time here). */
export async function saveSongFiles(tracks: Track[]): Promise<number> {
  await useLibrary.getState().ensureFresh(); // signed URLs expire
  await ui.settled();
  const t = trackById(tracks[0]?.id ?? '') ?? tracks[0];
  const v = t?.currentVersion;
  if (!v) return 0;
  const dir = new Directory(Paths.cache, 'export');
  // The share sheet may still be reading the last one when share() returns, so it's tidied up here instead.
  if (dir.exists) dir.delete();
  dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, v.filename.replace(/[/\\:]/g, '_'));
  if (isLocalId(t.id)) {
    await new File(v.url).copy(file);
    await Share.share({ url: file.uri });
    return 1;
  }
  const done = await File.createDownloadTask(`${v.url}&dl=${encodeURIComponent(v.filename)}`, file, { sessionType: 'foreground' }).downloadAsync();
  if (!done) return 0;
  await Share.share({ url: done.uri });
  return 1;
}

/** Hands over a file made here (a cut piece), and deletes it the next time one is made. */
export async function saveMade(files: UploadSource[]): Promise<number> {
  const f = files[0];
  if (!f?.uri) return 0;
  await ui.settled();
  await Share.share({ url: f.uri });
  // The share sheet may still be reading it.
  setTimeout(() => files.forEach((x) => x.dispose?.()), 5 * 60_000);
  return 1;
}
