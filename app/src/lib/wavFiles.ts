// iPhone: opens songs and videos as WAVs to cut from (shared/edit.ts does the cutting). Kept for the
// iPhone editor, which isn't built yet (TODO.md).
import type { TrackVersion } from '@shared/types';
import { readWav } from '@shared/wav';
import { Directory, File, FileMode, Paths } from 'expo-file-system';

import { convertToWav } from '../../modules/pocket-analysis';
import { useDownloads } from '@/stores/downloads';
import { fromUri, type UploadSource } from './source';
import type { OpenFile, PickedVideo } from './wavFiles.types';

/** A folder of its own for each file, so it can keep its real name. */
function tempDir(): Directory {
  const dir = new Directory(Paths.cache, 'edits', Math.random().toString(36).slice(2));
  dir.create({ idempotent: true, intermediates: true });
  return dir;
}
const drop = (dir: Directory) => {
  try {
    if (dir.exists) dir.delete();
  } catch {
    // Best effort: iOS clears the cache when it needs the room.
  }
};

async function open(uri: string, dispose: () => void): Promise<OpenFile | null> {
  const source = fromUri(uri, 'audio.wav', 'audio/wav');
  const read = async (a: number, b: number) => (await source.readChunk(a, b)) as Uint8Array;
  const wav = await readWav(source.size, read);
  return wav && { wav, read, dispose };
}

async function converted(uri: string, dir: Directory, bits: 16 | 24): Promise<OpenFile> {
  const out = new File(dir, 'audio.wav');
  await convertToWav(uri, out.uri, bits);
  const file = await open(out.uri, () => drop(dir));
  if (!file) throw new Error("The sound in this file couldn't be read.");
  return file;
}

/** The version's audio. Anything but a WAV is decoded into a 24-bit one first. */
export async function openSong(v: TrackVersion): Promise<OpenFile> {
  const dir = tempDir();
  try {
    let uri = useDownloads.getState().localUri(v.id) ?? v.url;
    if (/^https?:/.test(uri)) {
      const ext = v.filename.split('.').pop()?.toLowerCase() ?? 'wav';
      const done = await File.createDownloadTask(uri, new File(dir, `song.${ext}`), { sessionType: 'foreground' }).downloadAsync();
      if (!done) throw new Error("This song couldn't be downloaded.");
      uri = done.uri;
    }
    return (await open(uri, () => drop(dir))) ?? (await converted(uri, dir, 24));
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/** For the editor on the computer. The phone has none yet. */
export async function fetchSong(_v: TrackVersion): Promise<Blob> {
  throw new Error('Only on the computer.');
}
/** An audio file picked or dropped on the computer. */
export async function openAudio(_file: unknown, _durationMs?: number | null): Promise<OpenFile> {
  throw new Error('Only on the computer.');
}

/** Just the sound of a video. */
export async function openVideo(video: PickedVideo): Promise<OpenFile> {
  const dir = tempDir();
  try {
    return await converted(video.uri!, dir, 16);
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/** A file made of these bytes, ready to add or save. */
export async function newFile(name: string, blocks: AsyncIterable<Uint8Array>): Promise<UploadSource> {
  const dir = tempDir();
  try {
    const file = new File(dir, name.replace(/[/\\:]/g, '_'));
    file.create();
    const handle = file.open(FileMode.WriteOnly);
    try {
      for await (const b of blocks) await handle.writeBytes(b as Uint8Array<ArrayBuffer>);
    } finally {
      handle.close();
    }
    return { ...fromUri(file.uri, name, 'audio/wav'), dispose: () => drop(dir) };
  } catch (e) {
    drop(dir);
    throw e;
  }
}
