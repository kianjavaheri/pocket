// Native (iOS/Android) offline audio storage. Web gets a no-op twin in offline.web.ts.
import { Directory, File, Paths } from 'expo-file-system';

export const offlineSupported = true;

const dir = () => {
  const d = new Directory(Paths.document, 'audio');
  if (!d.exists) d.create({ idempotent: true, intermediates: true });
  return d;
};

/** versionId → local file URI for every fully downloaded file. */
export function scanDownloads(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of dir().list()) {
    if (entry instanceof File && !entry.name.endsWith('.part')) {
      out[entry.name.replace(/\.[^.]+$/, '')] = entry.uri;
    }
  }
  return out;
}

export async function downloadVersion(
  url: string,
  versionId: string,
  ext: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const d = dir();
  const part = new File(d, `${versionId}.part`);
  if (part.exists) part.delete();
  const task = File.createDownloadTask(url, part, {
    signal,
    onProgress: ({ bytesWritten, totalBytes }) => {
      if (totalBytes > 0) onProgress(bytesWritten / totalBytes);
    },
  });
  const file = await task.downloadAsync();
  if (!file) throw new Error('Download cancelled');
  const final = new File(d, `${versionId}.${ext}`);
  if (final.exists) final.delete();
  await file.move(final);
  return final.uri;
}

export function deleteDownload(uri: string) {
  const f = new File(uri);
  if (f.exists) f.delete();
}

export function downloadsSize(): number {
  return dir()
    .list()
    .reduce((sum, e) => sum + (e instanceof File ? e.size ?? 0 : 0), 0);
}
