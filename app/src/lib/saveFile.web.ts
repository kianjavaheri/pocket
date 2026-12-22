// Desktop and browser: save songs' files with their details (title, artist, cover…) written in by the server.
import type { Track } from '@shared/types';

import { trackById, useLibrary } from '@/stores/library';
import { isDesktop, markSaved } from './desktop';
import { isLocalId } from './localLibrary';

export const canSaveMany = true;

/** Songs kept on this device come straight from storage, as they are. */
const urlOf = (t: Track) => (isLocalId(t.id) ? t.currentVersion!.url : `${t.currentVersion!.url}&dl=${encodeURIComponent(t.currentVersion!.filename)}`);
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
      if (isLocalId(t.id)) a.download = t.currentVersion!.filename;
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
    await markSaved(target).catch(() => {});
    return 1;
  }
  const folder = await dialog.open({ directory: true, defaultPath: await path.downloadDir(), title: `Save ${tracks.length} songs to…` });
  if (typeof folder !== 'string') return 0;
  /** Never over a file that's already there (two songs can share a file name, or this is the export folder). */
  const freeName = async (name: string) => {
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 1; ; n++) {
      const target = await path.join(folder, n === 1 ? name : `${stem} (${n})${ext}`);
      if (!(await fs.exists(target))) return target;
    }
  };
  for (const t of tracks) {
    const bytes = await fetchBytes(t);
    const target = await freeName(safeName(t.currentVersion!.filename));
    await fs.writeFile(target, bytes);
    await markSaved(target).catch(() => {});
  }
  return tracks.length;
}
