// Desktop and browser: save songs' files with their details (title, artist, cover…) written in by the server.
import type { Track } from '@shared/types';

import { trackById, useLibrary } from '@/stores/library';
import { isDesktop } from './desktop';

export const canSaveMany = true;

const urlOf = (t: Track) => `${t.currentVersion!.url}&dl=${encodeURIComponent(t.currentVersion!.filename)}`;
const safeName = (name: string) => name.replace(/[/\\:*?"<>|]/g, '_');

/** One song: a Save dialog. Several: pick a folder and they all go in it. Resolves with how many were saved. */
export async function saveSongFiles(picked: Track[]): Promise<number> {
  await useLibrary.getState().ensureFresh(); // signed URLs expire
  const tracks = picked.map((t) => trackById(t.id) ?? t).filter((t) => t.currentVersion);
  if (!tracks.length) return 0;

  if (!isDesktop) {
    // The server sends these as attachments, so the browser saves them instead of playing them.
    for (const t of tracks) {
      const a = document.createElement('a');
      a.href = urlOf(t);
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (tracks.length > 1) await new Promise((r) => setTimeout(r, 400)); // browsers drop rapid-fire downloads
    }
    return tracks.length;
  }

  const dialog = await import('@tauri-apps/plugin-dialog');
  const fs = await import('@tauri-apps/plugin-fs');
  const path = await import('@tauri-apps/api/path');
  const fetchBytes = async (t: Track) => {
    const res = await fetch(urlOf(t));
    if (!res.ok) throw new Error(`Couldn't download ${t.title}.`);
    return new Uint8Array(await res.arrayBuffer());
  };

  if (tracks.length === 1) {
    const t = tracks[0]!;
    const target = await dialog.save({ defaultPath: await path.join(await path.downloadDir(), safeName(t.currentVersion!.filename)) });
    if (!target) return 0;
    await fs.writeFile(target, await fetchBytes(t));
    return 1;
  }
  const folder = await dialog.open({ directory: true, defaultPath: await path.downloadDir(), title: `Save ${tracks.length} songs to…` });
  if (typeof folder !== 'string') return 0;
  for (const t of tracks) await fs.writeFile(await path.join(folder, safeName(t.currentVersion!.filename)), await fetchBytes(t));
  return tracks.length;
}
