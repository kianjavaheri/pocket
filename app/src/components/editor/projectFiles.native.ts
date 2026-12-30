// iPhone: where saved projects are kept. Their files are in Documents/editor/<project>, the rest in AsyncStorage.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import { extOf, fromUri, type UploadSource } from '@/lib/source';
import type { Project } from './projects';
import type { LocalFile, SavedSource } from './sources.native';

const PREFIX = 'pocket.editor.';
const dirOf = (project: string) => new Directory(Paths.document, 'editor', project);
const listed = (project: string) => {
  const dir = dirOf(project);
  return dir.exists ? dir.list().filter((f): f is File => f instanceof File) : [];
};
const sourceIn = (f: File) => f.name.replace(/\..*$/, '');

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export async function all(): Promise<Project[]> {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
  if (!keys.length) return [];
  return (await AsyncStorage.multiGet(keys)).flatMap(([, raw]) => {
    try {
      return raw ? [JSON.parse(raw) as Project] : [];
    } catch {
      // One that can't be read shouldn't hide the rest.
      return [];
    }
  });
}
export async function get(id: string): Promise<Project | undefined> {
  const raw = await AsyncStorage.getItem(PREFIX + id);
  return raw ? (JSON.parse(raw) as Project) : undefined;
}
export const put = (p: Project) => AsyncStorage.setItem(PREFIX + p.id, JSON.stringify(p));
export async function remove(id: string) {
  await AsyncStorage.removeItem(PREFIX + id);
  const dir = dirOf(id);
  if (dir.exists) dir.delete();
}

export const sourcesIn = async (id: string) => listed(id).filter((f) => !f.name.endsWith('.part')).map(sourceIn);
/** Never stored as a path: iOS moves the app's folder on updates. */
export async function fileOf(project: string, s: SavedSource): Promise<LocalFile | undefined> {
  const f = listed(project).find((x) => sourceIn(x) === s.id && !x.name.endsWith('.part'));
  return f && { uri: f.uri, name: s.file.name, type: s.file.type, size: f.size };
}
export async function dropFiles(project: string, sources: string[]) {
  for (const f of listed(project)) if (sources.includes(sourceIn(f))) f.delete();
}
export async function putFile(project: string, source: string, f: LocalFile) {
  const dir = dirOf(project);
  dir.create({ idempotent: true, intermediates: true });
  // Under another name until it's all there.
  const part = new File(dir, `${source}.part`);
  if (part.exists) part.delete();
  await new File(f.uri).copy(part);
  await part.move(new File(dir, `${source}.${extOf(f.name) || 'audio'}`));
}

/** To read it bit by bit while it's sent to the cloud. */
export async function toSend(project: string, s: SavedSource): Promise<UploadSource | undefined> {
  const f = await fileOf(project, s);
  return f && fromUri(f.uri, f.name, f.type, f.size);
}
export async function download(project: string, s: SavedSource, url: string) {
  const dir = dirOf(project);
  dir.create({ idempotent: true, intermediates: true });
  const part = new File(dir, `${s.id}.part`);
  if (part.exists) part.delete();
  if (!(await File.createDownloadTask(url, part, { sessionType: 'foreground' }).downloadAsync())) throw new Error(`“${s.name}” didn’t download.`);
  await part.move(new File(dir, `${s.id}.${extOf(s.file.name) || 'audio'}`));
}

export function onLeaving(save: () => void) {
  AppState.addEventListener('change', (state) => state !== 'active' && save());
}
