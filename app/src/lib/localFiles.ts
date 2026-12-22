// iPhone storage for songs kept only on this device: files in Documents/local, their details in AsyncStorage.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';

import type { LocalRecord } from './localFiles.types';
import { fromUri, type UploadSource } from './source';

const PREFIX = 'pocket.local.';

const dir = () => {
  const d = new Directory(Paths.document, 'local');
  if (!d.exists) d.create({ idempotent: true, intermediates: true });
  return d;
};
const fileOf = (name: string) => new File(dir(), name);

/** Throws if storage can't be read, so a hiccup is never mistaken for "no songs". */
export async function loadRecords(userId: string): Promise<LocalRecord[]> {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
  if (!keys.length) return [];
  const out: LocalRecord[] = [];
  for (const [, raw] of await AsyncStorage.multiGet(keys)) {
    if (!raw) continue;
    try {
      const rec = JSON.parse(raw) as LocalRecord;
      if (rec.userId === userId) out.push(rec);
    } catch {
      // One unreadable entry shouldn't hide the rest.
    }
  }
  return out;
}

export const saveRecord = (rec: LocalRecord) => AsyncStorage.setItem(PREFIX + rec.id, JSON.stringify(rec));
export const deleteRecord = (id: string) => AsyncStorage.removeItem(PREFIX + id);

export async function putAudio(name: string, source: UploadSource): Promise<void> {
  const to = fileOf(name);
  if (to.exists) to.delete();
  if (!source.uri) throw new Error("Couldn't read that file.");
  await new File(source.uri).copy(to);
}

export async function putImage(name: string, body: Blob | Uint8Array): Promise<void> {
  const to = fileOf(name);
  to.write(body instanceof Uint8Array ? body : new Uint8Array(await body.arrayBuffer()));
}

/** Where the file is right now (iOS moves the app's folder on updates, so this is never stored). */
export const urlOf = async (name: string): Promise<string> => fileOf(name).uri;
export const releaseUrl = (_url: string) => {};

export async function removeFile(name: string): Promise<void> {
  const f = fileOf(name);
  if (f.exists) f.delete();
}

export async function readImage(name: string): Promise<Blob | Uint8Array> {
  return fileOf(name).bytes();
}

export const readAudio = async (name: string, filename: string, mime: string, size: number): Promise<UploadSource> => fromUri(fileOf(name).uri, filename, mime, size);
