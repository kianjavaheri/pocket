// Native: expo/fetch accepts Uint8Array bodies and streams them efficiently.
import { fetch } from 'expo/fetch';

import { ApiError, authHeader } from './api';

export async function sendPart(
  url: string,
  body: Blob | Uint8Array,
  onProgress: (sentBytes: number) => void,
  signal?: AbortSignal,
): Promise<{ partNumber: number; etag: string }> {
  // expo/fetch waits forever on a dead connection; a 16 MB part that takes this long is one. The caller tries again.
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, 5 * 60_000);
  let res;
  let data;
  try {
    res = await fetch(url, {
      method: 'PUT',
      headers: { ...authHeader(), 'content-type': 'application/octet-stream' },
      body: body as unknown as ArrayBuffer,
      signal: ctrl.signal,
    });
    data = await res.json().catch(() => null);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'upload_failed', data?.message ?? `Upload failed (${res.status})`);
  onProgress(body instanceof Uint8Array ? body.byteLength : body.size);
  return data;
}
