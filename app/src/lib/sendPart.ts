// Native: expo/fetch accepts Uint8Array bodies and streams them efficiently.
import { fetch } from 'expo/fetch';

import { ApiError, authHeader } from './api';

export async function sendPart(
  url: string,
  body: Blob | Uint8Array,
  onProgress: (sentBytes: number) => void,
  signal?: AbortSignal,
): Promise<{ partNumber: number; etag: string }> {
  const res = await fetch(url, {
    method: 'PUT',
    headers: { ...authHeader(), 'content-type': 'application/octet-stream' },
    body: body as unknown as ArrayBuffer,
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'upload_failed', data?.message ?? `Upload failed (${res.status})`);
  onProgress(body instanceof Uint8Array ? body.byteLength : body.size);
  return data;
}
