// Desktop and browser storage for songs kept only on this device: IndexedDB holds the files and their details.
import type { LocalRecord } from './localFiles.types';
import type { UploadSource } from './source';
import { fromBrowserFile } from './source.web';

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('pocket-local', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('songs', { keyPath: 'id' });
      req.result.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Storage is unavailable.'));
  });
  opening.catch(() => (opening = null));
  return opening;
}

/** Runs one request and resolves once it's safely committed. */
async function run<T>(store: 'songs' | 'files', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    const fail = () => {
      const e = tx.error ?? req.error;
      reject(e?.name === 'QuotaExceededError' ? new Error("There isn't enough storage space for this song.") : (e ?? new Error('Storage error.')));
    };
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = fail;
    tx.onabort = fail;
  });
}

export async function loadRecords(userId: string): Promise<LocalRecord[]> {
  const all = (await run('songs', 'readonly', (s) => s.getAll())) as LocalRecord[];
  return all.filter((r) => r.userId === userId);
}

export const saveRecord = async (rec: LocalRecord): Promise<void> => void (await run('songs', 'readwrite', (s) => s.put(rec)));
export const deleteRecord = async (id: string): Promise<void> => void (await run('songs', 'readwrite', (s) => s.delete(id)));

let persisted = false;
export async function putAudio(name: string, source: UploadSource): Promise<void> {
  if (!persisted) {
    persisted = true;
    // Ask the browser not to clear this under storage pressure: it's the only copy.
    void navigator.storage?.persist?.().catch(() => {});
  }
  const body = await source.readChunk(0, source.size);
  // Read it in now: a File only points at the original, which may be gone by the time it's played.
  const bytes = body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : await body.arrayBuffer();
  await run('files', 'readwrite', (s) => s.put(new Blob([bytes], { type: source.mime }), name));
}

export const putImage = async (name: string, body: Blob | Uint8Array): Promise<void> =>
  void (await run('files', 'readwrite', (s) => s.put(body instanceof Uint8Array ? new Blob([body as Uint8Array<ArrayBuffer>]) : body, name)));

async function read(name: string): Promise<Blob> {
  const blob = (await run('files', 'readonly', (s) => s.get(name))) as Blob | undefined;
  if (!blob) throw new Error("This song's file is missing from this device.");
  return blob;
}

export const urlOf = async (name: string): Promise<string> => URL.createObjectURL(await read(name));
export const releaseUrl = (url: string) => URL.revokeObjectURL(url);
export const removeFile = async (name: string): Promise<void> => void (await run('files', 'readwrite', (s) => s.delete(name)));
export const readImage = async (name: string): Promise<Blob | Uint8Array> => read(name);
export const readAudio = async (name: string, filename: string, mime: string, _size: number): Promise<UploadSource> =>
  fromBrowserFile(new File([await read(name)], filename, { type: mime }));
