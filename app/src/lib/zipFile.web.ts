// Computer and browser: a zip that's written while the files come in.
import type { TrackVersion } from '@shared/types';
import { crc32 } from '@shared/zip';

import { isDesktop } from './desktop';
import type { UploadSource } from './source';
import { fromBrowserFile } from './source.web';
import type { Fetched, ZipTarget } from './zipFile.types';

const STEP = 4 * 1024 * 1024;

export async function fetchFile(url: string, signal: AbortSignal): Promise<Fetched> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('A file didn’t download.');
  const blob = await res.blob();
  let crc = 0;
  for (let at = 0; at < blob.size; at += STEP) crc = crc32(new Uint8Array(await blob.slice(at, at + STEP).arrayBuffer()), crc);
  return { size: blob.size, crc, body: blob, dispose() {} };
}

/** A version's file as it was uploaded, to keep here. */
export async function fetchSource(v: TrackVersion, signal: AbortSignal): Promise<{ source: UploadSource; dispose(): void }> {
  const res = await fetch(v.url, { signal });
  if (!res.ok) throw new Error('A file didn’t download.');
  return { source: fromBrowserFile(new File([await res.blob()], v.filename, { type: v.mime })), dispose() {} };
}

type Picker = (o: object) => Promise<{ createWritable(): Promise<{ write(b: BufferSource | Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> }>;

/** Null: they closed the window that asks where. Has to be the first thing after a press, or the browser won't ask. */
export async function openZip(name: string): Promise<ZipTarget | null> {
  if (isDesktop) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile, remove } = await import('@tauri-apps/plugin-fs');
    const { join, downloadDir } = await import('@tauri-apps/api/path');
    const target = await save({ defaultPath: await join(await downloadDir(), name), filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (!target) return null;
    let first = true;
    const put = async (b: Uint8Array) => {
      await writeFile(target, b, { append: !first });
      first = false;
    };
    return {
      async write(part) {
        if (part instanceof Uint8Array) return put(part);
        for (let at = 0; at < (part as Blob).size; at += STEP) await put(new Uint8Array(await (part as Blob).slice(at, at + STEP).arrayBuffer()));
      },
      done: async () => {},
      cancel: () => (first ? Promise.resolve() : remove(target).catch(() => {})),
    };
  }
  const pick = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (pick) {
    try {
      const handle = await pick.call(window, { suggestedName: name, types: [{ description: 'Zip', accept: { 'application/zip': ['.zip'] } }] });
      const file = await handle.createWritable();
      return { write: (part) => file.write(part as Blob), done: () => file.close(), cancel: () => file.abort().catch(() => {}) };
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      // Not allowed here (inside another page, say): the ordinary way.
    }
  }
  const parts: BlobPart[] = [];
  return {
    write: async (part) => void parts.push(part as BlobPart),
    async done() {
      const url = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
    },
    async cancel() {
      parts.length = 0;
    },
  };
}
