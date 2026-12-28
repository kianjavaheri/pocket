// Desktop and browser: save songs' files with their details (title, artist, cover…) written in by the server.
import type { Track } from '@shared/types';

import { trackById, useLibrary } from '@/stores/library';
import { isDesktop } from './desktop';
import { markSaved } from './exportWatcher';
import { isLocalId } from './localLibrary';
import type { UploadSource } from './source';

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
    await markSaved(target, t.id).catch(() => {});
    return 1;
  }
  const folder = await dialog.open({ directory: true, defaultPath: await path.downloadDir(), title: `Save ${tracks.length} songs to…` });
  if (typeof folder !== 'string') return 0;
  for (const t of tracks) {
    const bytes = await fetchBytes(t);
    const target = await freeName(folder, safeName(t.currentVersion!.filename));
    await fs.writeFile(target, bytes);
    await markSaved(target, t.id).catch(() => {});
  }
  return tracks.length;
}

/** Never over a file that's already there (two songs can share a file name, or this is the export folder). */
async function freeName(folder: string, name: string) {
  const { exists } = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const target = await join(folder, n === 1 ? name : `${stem} (${n})${ext}`);
    if (!(await exists(target))) return target;
  }
}

/** Files made here (cut pieces): one gets a Save dialog, several a folder. Resolves with how many were saved. */
export async function saveMade(files: UploadSource[]): Promise<number> {
  const bytes = async (f: UploadSource) => (await f.readChunk(0, f.size)) as Blob;
  if (!files.length) return 0;
  if (!isDesktop) {
    for (const f of files) {
      const url = URL.createObjectURL(await bytes(f));
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName(f.name);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (files.length > 1) await new Promise((r) => setTimeout(r, 400)); // browsers drop rapid-fire downloads
    }
    return files.length;
  }
  const dialog = await import('@tauri-apps/plugin-dialog');
  const fs = await import('@tauri-apps/plugin-fs');
  const path = await import('@tauri-apps/api/path');
  const write = async (target: string, f: UploadSource) => {
    await fs.writeFile(target, new Uint8Array(await (await bytes(f)).arrayBuffer()));
    await markSaved(target, null).catch(() => {});
  };
  if (files.length === 1) {
    const target = await dialog.save({ defaultPath: await path.join(await path.downloadDir(), safeName(files[0]!.name)) });
    if (!target) return 0;
    await write(target, files[0]!);
    return 1;
  }
  const folder = await dialog.open({ directory: true, defaultPath: await path.downloadDir(), title: `Save ${files.length} files to…` });
  if (typeof folder !== 'string') return 0;
  for (const f of files) await write(await freeName(folder, safeName(f.name)), f);
  return files.length;
}
