// Web: XHR gives byte-level upload progress, which fetch() still can't.
import { ApiError, authHeader } from './api';

export function sendPart(
  url: string,
  body: Blob | Uint8Array,
  onProgress: (sentBytes: number) => void,
  signal?: AbortSignal,
): Promise<{ partNumber: number; etag: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ApiError(0, 'aborted', 'Upload cancelled.'));
    const xhr = new XMLHttpRequest();
    // No bytes moving for a minute: give up on this try (the caller tries the part again).
    let stall: ReturnType<typeof setTimeout>;
    const alive = () => {
      clearTimeout(stall);
      stall = setTimeout(() => xhr.abort(), 60_000);
    };
    const onAbort = () => xhr.abort();
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(authHeader())) xhr.setRequestHeader(k, v);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      alive();
      onProgress(e.loaded);
    };
    xhr.onloadend = () => {
      clearTimeout(stall);
      signal?.removeEventListener('abort', onAbort);
    };
    xhr.onload = () => {
      let data: { error?: string; message?: string; partNumber: number; etag: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
      else reject(new ApiError(xhr.status, data?.error ?? 'upload_failed', data?.message ?? `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'offline', 'Network error while uploading.'));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', signal?.aborted ? 'Upload cancelled.' : 'The connection stalled.'));
    signal?.addEventListener('abort', onAbort);
    alive();
    xhr.send(body as Blob);
  });
}
