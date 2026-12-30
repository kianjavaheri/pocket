// iPhone: a zip in Pocket's own temporary folder, handed to the share sheet when it's complete.
import type { TrackVersion } from '@shared/types';
import { crc32 } from '@shared/zip';
import { Directory, File, type FileHandle, Paths } from 'expo-file-system';
import { Share } from 'react-native';

import { ui } from '@/stores/ui';
import { fromUri, type UploadSource } from './source';
import type { Fetched, ZipTarget } from './zipFile.types';

const STEP = 1024 * 1024;
const breathe = () => new Promise<void>((r) => setTimeout(r));

function folder(name: string, fresh = false) {
  const dir = new Directory(Paths.cache, name);
  if (fresh && dir.exists) dir.delete();
  dir.create({ idempotent: true, intermediates: true });
  return dir;
}

let count = 0;
/** Downloads (or copies) into a temporary file. */
async function toFile(url: string, signal: AbortSignal): Promise<File> {
  const file = new File(folder('zip-parts'), `${++count}.part`);
  if (file.exists) file.delete();
  if (url.startsWith('file:')) {
    await new File(url).copy(file);
    return file;
  }
  const task = File.createDownloadTask(url, file, { sessionType: 'foreground' });
  const stop = () => task.cancel();
  signal.addEventListener('abort', stop);
  try {
    if (!(await task.downloadAsync())) throw new Error('A file didn’t download.');
  } finally {
    signal.removeEventListener('abort', stop);
  }
  return file;
}
export async function fetchFile(url: string, signal: AbortSignal): Promise<Fetched> {
  const file = await toFile(url, signal);
  let crc = 0;
  await each(file, async (b) => void (crc = crc32(b, crc)));
  return { size: file.size, crc, body: file.uri, dispose: () => file.exists && file.delete() };
}
/** A version's file as it was uploaded, to keep here. */
export async function fetchSource(v: TrackVersion, signal: AbortSignal): Promise<{ source: UploadSource; dispose(): void }> {
  const file = await toFile(v.url, signal);
  return { source: fromUri(file.uri, v.filename, v.mime, file.size), dispose: () => file.exists && file.delete() };
}

/** In pieces, letting the screen draw in between. */
async function each(file: File, fn: (b: Uint8Array) => Promise<void>) {
  const from: FileHandle = file.open();
  try {
    for (let left = file.size; left > 0; ) {
      const b = await from.readBytes(Math.min(STEP, left));
      if (!b.length) throw new Error('A file couldn’t be read to the end.');
      await fn(b);
      left -= b.length;
      await breathe();
    }
  } finally {
    from.close();
  }
}

export async function openZip(name: string): Promise<ZipTarget | null> {
  // The share sheet may still be reading the last one when share() returns, so it's tidied up here instead.
  const file = new File(folder('zip', true), name);
  folder('zip-parts', true);
  file.create();
  const to = file.open();
  return {
    async write(part) {
      if (part instanceof Uint8Array) return to.writeBytes(part);
      await each(new File(part as string), (b) => to.writeBytes(b));
    },
    async done() {
      to.close();
      await ui.settled();
      await Share.share({ url: file.uri });
    },
    async cancel() {
      to.close();
      if (file.exists) file.delete();
    },
  };
}
