// Browser and computer: where saved projects are kept, in IndexedDB. projectFiles.native.ts is the iPhone's.
import type { UploadSource } from '@/lib/source';
import { fromBrowserFile } from '@/lib/source.web';
import { thisDevice } from '@/lib/uploadTo';
import type { Project } from './projects';
import type { SavedSource } from './sources';

let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('pocket-editor', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
      req.result.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Storage is unavailable.'));
  });
  opening.catch(() => (opening = null));
  return opening;
}

/** Runs requests together and resolves once they're safely committed. */
async function run<T>(mode: IDBTransactionMode, fn: (projects: IDBObjectStore, files: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'files'], mode);
    const req = fn(tx.objectStore('projects'), tx.objectStore('files'));
    const fail = () => {
      const name = tx.error?.name;
      reject(name === 'QuotaExceededError' ? new Error(`There isn’t enough free space ${thisDevice === 'this browser' ? 'for this browser' : 'on this computer'}.`) : (tx.error ?? new Error('Storage error.')));
    };
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = fail;
    tx.onabort = fail;
  });
}

const keyOf = (project: string, source: string) => `${project}/${source}`;
const ofProject = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);

export const newId = () => crypto.randomUUID();
export const all = async () => ((await run('readonly', (projects) => projects.getAll())) ?? []) as Project[];
export const get = async (id: string) => (await run('readonly', (projects) => projects.get(id))) as Project | undefined;
export const put = async (p: Project) => void (await run('readwrite', (projects) => void projects.put(p)));
/** With its files. */
export const remove = async (id: string) =>
  void (await run('readwrite', (projects, files) => {
    projects.delete(id);
    files.delete(ofProject(id));
  }));

/** The files kept for a project, by their source's id. */
export const sourcesIn = async (id: string) => (((await run('readonly', (_, files) => files.getAllKeys(ofProject(id)))) ?? []) as string[]).map((k) => k.slice(id.length + 1));
export const fileOf = async (project: string, s: SavedSource) => (await run('readonly', (_, files) => files.get(keyOf(project, s.id)))) as Blob | undefined;
export const dropFiles = async (project: string, sources: string[]) => void (await run('readwrite', (_, files) => sources.forEach((s) => files.delete(keyOf(project, s)))));

/** Bigger than this isn't read into memory first. */
const IN_MEMORY = 1024 ** 3;
let persisted = false;
export async function putFile(project: string, source: string, f: Blob) {
  if (!persisted) {
    persisted = true;
    void navigator.storage?.persist?.().catch(() => {});
  }
  // A picked file only points at the original, which can be moved or deleted: the copy is of what's in it.
  const copy = f.size > IN_MEMORY ? f : new Blob([await f.arrayBuffer()], { type: f.type });
  await run('readwrite', (_, files) => void files.put(copy, keyOf(project, source)));
}

/** To read it bit by bit while it's sent to the cloud. */
export async function toSend(project: string, s: SavedSource): Promise<UploadSource | undefined> {
  const f = await fileOf(project, s);
  return f && fromBrowserFile(new File([f], s.file.name, { type: s.file.type }));
}
export async function download(project: string, s: SavedSource, url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`“${s.name}” didn’t download.`);
  await putFile(project, s.id, new Blob([await res.blob()], { type: s.file.type }));
}

/** The page may be gone after this. */
export function onLeaving(save: () => void) {
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => document.hidden && save());
}
