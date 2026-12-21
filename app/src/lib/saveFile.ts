// iPhone: hand a song's file to the share sheet (AirDrop, Save to Files, Messages…), with the song's
// details written into it by the server.
import type { Track } from '@shared/types';
import { Directory, File, Paths } from 'expo-file-system';
import { Share } from 'react-native';

import { trackById, useLibrary } from '@/stores/library';

export const canSaveMany = false;

/** Resolves with how many were handed over (just the first song: the share sheet takes one file at a time here). */
export async function saveSongFiles(tracks: Track[]): Promise<number> {
  await useLibrary.getState().ensureFresh(); // signed URLs expire
  const t = trackById(tracks[0]?.id ?? '') ?? tracks[0];
  const v = t?.currentVersion;
  if (!v) return 0;
  const dir = new Directory(Paths.cache, 'export');
  if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, v.filename.replace(/[/\\:]/g, '_'));
  if (file.exists) file.delete();
  const done = await File.createDownloadTask(`${v.url}&dl=${encodeURIComponent(v.filename)}`, file).downloadAsync();
  if (!done) return 0;
  await Share.share({ url: done.uri });
  return 1;
}
