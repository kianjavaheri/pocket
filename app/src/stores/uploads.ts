import { AUDIO_EXTENSIONS } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { sendPart } from '@/lib/sendPart';
import type { UploadSource } from '@/lib/source';
import { useDownloads } from './downloads';
import { findTrack, useLibrary } from './library';
import { ui } from './ui';

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  sent: number;
  status: 'queued' | 'uploading' | 'finishing' | 'done' | 'error';
  error?: string;
  trackId?: string;
  versionNumber?: number;
  /** Filed under this song as a stem. */
  stemOf?: string;
}

interface UploadsState {
  items: UploadItem[];
  enqueue(sources: UploadSource[], opts?: { trackId?: string }): number;
  cancel(id: string): void;
  /** Drop everything still waiting (not the one in flight). */
  cancelQueued(): void;
  clearFinished(): void;
}

const PART_CONCURRENCY = 3;

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
const refreshSoon = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void useLibrary.getState().refresh(), 1500);
};

export const isAudioFile = (name: string) =>
  (AUDIO_EXTENSIONS as readonly string[]).includes(name.split('.').pop()?.toLowerCase() ?? '');

export const useUploads = create<UploadsState>((set, get) => {
  const jobs = new Map<string, { source: UploadSource; trackId?: string; ctrl: AbortController; versionId?: string }>();
  let running = false;

  const patch = (id: string, p: Partial<UploadItem>) =>
    set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));

  async function run(id: string) {
    const job = jobs.get(id)!;
    const { source, ctrl } = job;
    patch(id, { status: 'uploading' });

    // Decode for waveform, duration, tempo/key/loudness in parallel with the upload.
    const analysis = source.analyze().catch(() => null);

    const init = await api.createUpload({ filename: source.name, sizeBytes: source.size, mime: source.mime, trackId: job.trackId, exportedAt: source.exportedAt });
    job.versionId = init.versionId;

    const sentByPart = new Map<number, number>();
    const report = () => patch(id, { sent: [...sentByPart.values()].reduce((a, b) => a + b, 0) });
    const parts: { partNumber: number; etag: string }[] = [];
    let next = 1;

    const worker = async () => {
      while (next <= init.partCount) {
        const n = next++;
        const start = (n - 1) * init.partSize;
        const end = Math.min(source.size, start + init.partSize);
        const chunk = await source.readChunk(start, end);
        let attempt = 0;
        for (;;) {
          try {
            parts.push(
              await sendPart(api.partUrl(init.versionId, n), chunk, (b) => {
                sentByPart.set(n, b);
                report();
              }, ctrl.signal),
            );
            break;
          } catch (e) {
            if (ctrl.signal.aborted || ++attempt >= 4) throw e;
            await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, init.partCount) }, worker));

    patch(id, { status: 'finishing', sent: source.size });
    const a = await analysis;
    const { duplicateOfVersion, ...track } = await api.completeUpload(init.versionId, {
      parts,
      durationMs: a?.durationMs ?? null,
      peaks: a?.peaks ?? null,
      analysis: a?.analysis ?? null,
    });
    useLibrary.getState().upsertTrack(track);
    useDownloads.getState().sync();
    source.onUploaded?.();
    if (duplicateOfVersion && !source.quiet) ui.toast(`Same audio as v${duplicateOfVersion}, skipped`);
    const song = track.parentId ? findTrack(useLibrary.getState(), track.parentId) : undefined;
    patch(id, { status: 'done', trackId: track.id, versionNumber: duplicateOfVersion ?? init.versionNumber, stemOf: song?.title });
    // A new song can adopt stems uploaded before it; pick up the regrouping once things settle.
    if (!track.parentId) refreshSoon();
  }

  async function drain() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const item = get().items.find((i) => i.status === 'queued');
        if (!item) break;
        try {
          await run(item.id);
        } catch (e) {
          const job = jobs.get(item.id);
          if (job?.versionId) api.cancelUpload(job.versionId).catch(() => {});
          if (!job?.ctrl.signal.aborted) {
            patch(item.id, { status: 'error', error: e instanceof ApiError ? e.message : (e as Error).message });
          }
        } finally {
          jobs.delete(item.id);
        }
      }
    } finally {
      running = false;
    }
    // Auto-clear successful uploads after a moment.
    setTimeout(() => set((s) => ({ items: s.items.filter((i) => i.status !== 'done' || jobs.has(i.id)) })), 4000);
  }

  return {
    items: [],

    enqueue(sources, opts) {
      const accepted = sources.filter((s) => isAudioFile(s.name));
      const items: UploadItem[] = accepted.map((s) => {
        const id = Math.random().toString(36).slice(2);
        jobs.set(id, { source: s, trackId: opts?.trackId, ctrl: new AbortController() });
        return { id, name: s.name, size: s.size, sent: 0, status: 'queued' };
      });
      set((s) => ({ items: [...s.items, ...items] }));
      void drain();
      return accepted.length;
    },

    cancel(id) {
      const job = jobs.get(id);
      job?.ctrl.abort();
      set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    },

    cancelQueued() {
      const queued = new Set(get().items.filter((i) => i.status === 'queued').map((i) => i.id));
      queued.forEach((id) => jobs.delete(id));
      set((s) => ({ items: s.items.filter((i) => !queued.has(i.id)) }));
    },

    clearFinished() {
      set((s) => ({ items: s.items.filter((i) => i.status === 'queued' || i.status === 'uploading' || i.status === 'finishing') }));
    },
  };
});
