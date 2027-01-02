// iPhone: opens songs and videos as WAVs to cut from (components/editor/). wavFiles.web.ts does it everywhere else.
import type { TrackVersion } from '@shared/types';
import { readWav } from '@shared/wav';
import { Directory, File, Paths } from 'expo-file-system';

import { convertToWav } from '../../modules/pocket-analysis';
import { nativePlayer } from '../../modules/pocket-player';
import { useDownloads } from '@/stores/downloads';
import { engine } from './engine';
import { extOf, fromUri, type UploadSource } from './source';
import type { OpenFile, PickedVideo } from './wavFiles.types';

/** A folder of its own for each file, so it can keep its real name. */
function tempDir(parent = 'edits'): Directory {
  const dir = new Directory(Paths.cache, parent, Math.random().toString(36).slice(2));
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

const OPEN = 'editor-open';
let cleared = false;
/** For files that are only needed while the editor has them open. What's left from last time goes first. */
function openDir(): Directory {
  if (!cleared) {
    cleared = true;
    drop(new Directory(Paths.cache, OPEN));
  }
  return tempDir(OPEN);
}

/** A file on this phone. Anything but a WAV is turned into one first. */
export async function openLocal(uri: string, bits: 16 | 24 = 24): Promise<OpenFile> {
  const as = async (at: string, dispose: () => void): Promise<OpenFile | null> => {
    const source = fromUri(at, 'audio.wav', 'audio/wav');
    const read = async (a: number, b: number) => (await source.readChunk(a, b)) as Uint8Array;
    const wav = await readWav(source.size, read);
    return wav && { wav, read, uri: at, dispose };
  };
  const plain = await as(uri, () => {});
  if (plain) return plain;
  const dir = openDir();
  try {
    const out = new File(dir, 'audio.wav');
    await convertToWav(uri, out.uri, bits);
    const file = await as(out.uri, () => drop(dir));
    if (!file) throw new Error("The sound in this file couldn't be read.");
    return file;
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/** The same sound at another rate. */
export async function atRate(uri: string, rate: number): Promise<{ uri: string; dispose: () => void }> {
  const dir = openDir();
  try {
    const out = new File(dir, `${rate}.wav`);
    await convertToWav(uri, out.uri, 24, rate);
    return { uri: out.uri, dispose: () => drop(dir) };
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/** The same sound faster or slower, its pitch kept or going along. */
export async function atSpeed(uri: string, rate: number, speed: number, keepPitch: boolean): Promise<{ uri: string; dispose: () => void }> {
  if (!nativePlayer?.editSpeed) throw new Error('Update Pocket on this iPhone to change the speed.');
  const dir = openDir();
  try {
    const out = new File(dir, `${speed}.wav`);
    await nativePlayer.editSpeed(uri, rate, speed, keepPitch, out.uri);
    return { uri: out.uri, dispose: () => drop(dir) };
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/** A copy of a version's file, downloaded first if it isn't on this phone yet. (A copy: the original may be cleared away meanwhile. It takes no room.) */
export async function songFile(v: TrackVersion): Promise<{ uri: string; dispose: () => void }> {
  const here = useDownloads.getState().localUri(v.id) ?? engine.localFile(v.id) ?? v.url;
  const dir = openDir();
  const file = new File(dir, `song.${extOf(v.filename) || 'wav'}`);
  try {
    if (!/^https?:/.test(here)) await new File(here).copy(file);
    else if (!(await File.createDownloadTask(here, file, { sessionType: 'foreground' }).downloadAsync())) throw new Error("This song couldn't be downloaded.");
    return { uri: file.uri, dispose: () => drop(dir) };
  } catch (e) {
    drop(dir);
    throw e;
  }
}

/** Where a file that's about to be made goes, ready to add or save once it's there. */
export function placeFor(name: string, type = 'audio/wav'): { uri: string; ready: () => UploadSource; dispose: () => void } {
  const dir = tempDir();
  const { uri } = new File(dir, name.replace(/[/\\:]/g, '_'));
  const dispose = () => drop(dir);
  return { uri, dispose, ready: () => ({ ...fromUri(uri, name, type), dispose }) };
}

// Browser and computer only (wavFiles.web.ts). Here for their types.
const elsewhere = () => Promise.reject(new Error('Only in a browser.'));
export const fetchSong = (_v: TrackVersion): Promise<Blob> => elsewhere();
export const openAudio = (_file: Blob, _durationMs?: number | null): Promise<OpenFile> => elsewhere();
export const openVideo = (_video: PickedVideo): Promise<OpenFile> => elsewhere();
export const newFile = (_name: string, _blocks: AsyncIterable<Uint8Array>, _type?: string): Promise<UploadSource> => elsewhere();
