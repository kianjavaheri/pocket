import { AUDIO_EXTENSIONS, type CompleteUploadResponse, type CreateUploadRequest, type Track, type TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { api, ApiError } from '@/lib/api';
import { isLocalId, local } from '@/lib/localLibrary';
import { sendPart } from '@/lib/sendPart';
import type { LocalAnalysis, UploadSource } from '@/lib/source';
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
  /** See UploadSource.key. */
  key?: string;
  /** Kept on this device, not uploaded. */
  local?: boolean;
  /** Filed under this song as a stem. */
  stemOf?: string;
}

interface UploadsState {
  items: UploadItem[];
  /** `local`: keep them only on this device. A new version always goes where its song is. */
  enqueue(sources: UploadSource[], opts?: { trackId?: string; local?: boolean }): number;
  /** Upload a song kept on this device (every version, its notes, cover and details), then drop the local copy. */
  moveToCloud(track: Track, stemOf?: string): void;
  /** Try a failed one again. */
  retry(id: string): void;
  cancel(id: string): void;
  /** Drop everything still waiting (not the one in flight). */
  cancelQueued(): void;
  clearFinished(): void;
  /** Signed out: stop everything, so nothing lands in the next account. */
  reset(): void;
}

interface Job {
  source?: UploadSource;
  ctrl: AbortController;
  /** The upload in flight, to cancel on the server if it stops. */
  versionId?: string;
  run(id: string): Promise<void>;
}

/** Called after a song moved to the cloud, with its new self and each old version id's new version. */
type Moved = (oldId: string, track: Track, versions: Map<string, TrackVersion>) => void;
let onMoved: Moved = () => {};
export const setOnMoved = (fn: Moved) => void (onMoved = fn);

const PART_CONCURRENCY = 3;

/** Runs a call to the server, trying again when the connection (not the server's answer) was the problem. */
async function sturdy<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    stopIfCancelled(signal);
    try {
      return await call();
    } catch (e) {
      const passing = e instanceof ApiError && (e.status === 0 || e.status >= 500);
      if (!passing || attempt >= 3 || signal.aborted) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    }
  }
}
function stopIfCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new ApiError(0, 'aborted', 'Upload cancelled.');
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
const refreshSoon = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void useLibrary.getState().refresh(), 1500);
};

export const isAudioFile = (name: string) =>
  (AUDIO_EXTENSIONS as readonly string[]).includes(name.split('.').pop()?.toLowerCase() ?? '');

export const useUploads = create<UploadsState>((set, get) => {
  const jobs = new Map<string, Job>();
  /** Makes the job again, for a retry. Kept until the item leaves the list. */
  const makers = new Map<string, () => Job>();
  let running = false;

  const patch = (id: string, p: Partial<UploadItem>) =>
    set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));

  /** Sends one file and finishes the upload. `onSent` hears the bytes sent so far. */
  async function send(
    job: Job,
    source: UploadSource,
    req: Pick<CreateUploadRequest, 'trackId' | 'title' | 'forceNewTrack' | 'exportedAt'>,
    analysis: Promise<LocalAnalysis | null>,
    onSent: (bytes: number) => void,
    onFinishing: () => void,
  ): Promise<{ done: CompleteUploadResponse; versionId: string; versionNumber: number }> {
    const { ctrl } = job;
    const init = await sturdy(ctrl.signal, () => api.createUpload({ filename: source.name, sizeBytes: source.size, mime: source.mime, ...req }));
    job.versionId = init.versionId;
    stopIfCancelled(ctrl.signal);

    const sentByPart = new Map<number, number>();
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
                onSent([...sentByPart.values()].reduce((x, y) => x + y, 0));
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

    onFinishing();
    const a = await analysis;
    const done = await sturdy(ctrl.signal, () =>
      api.completeUpload(init.versionId, { parts, durationMs: a?.durationMs ?? null, peaks: a?.peaks ?? null, analysis: a?.analysis ?? null }),
    );
    job.versionId = undefined;
    return { done, versionId: init.versionId, versionNumber: init.versionNumber };
  }

  const uploadJob = (source: UploadSource, trackId?: string): Job => {
    const job: Job = {
      source,
      ctrl: new AbortController(),
      async run(id) {
        patch(id, { status: 'uploading' });
        await source.prepare?.();
        // Decode for waveform, duration, tempo/key/loudness in parallel with the upload.
        const analysis = source.analyze().catch(() => null);
        const { done, versionNumber } = await send(
          job,
          source,
          { trackId, exportedAt: source.exportedAt },
          analysis,
          (sent) => patch(id, { sent }),
          () => patch(id, { status: 'finishing', sent: source.size }),
        );
        const { duplicateOfVersion, uploadedVersionNumber, ...track } = done;
        useLibrary.getState().upsertTrack(track);
        useDownloads.getState().sync();
        source.onUploaded?.();
        if (duplicateOfVersion && !source.quiet) ui.toast(`Same audio as v${duplicateOfVersion}, skipped`);
        const song = track.parentId ? findTrack(useLibrary.getState(), track.parentId) : undefined;
        patch(id, { status: 'done', trackId: track.id, versionNumber: duplicateOfVersion ?? uploadedVersionNumber ?? versionNumber, stemOf: song?.title });
        // A new song can adopt stems uploaded before it; pick up the regrouping once things settle.
        if (!track.parentId) refreshSoon();
      },
    };
    return job;
  };

  const keepJob = (source: UploadSource, trackId?: string): Job => ({
    source,
    ctrl: new AbortController(),
    async run(id) {
      patch(id, { status: 'finishing' });
      const { track, versionNumber, duplicateOfVersion, filed } = await local.add(source, await source.analyze().catch(() => null), trackId);
      [track, ...(filed ?? [])].forEach(useLibrary.getState().upsertTrack);
      if (duplicateOfVersion) ui.toast(`Same audio as v${duplicateOfVersion}, skipped`);
      patch(id, { status: 'done', trackId: track.id, versionNumber });
    },
  });

  const moveJob = (songId: string, stemOf?: string): Job => {
    const job: Job = {
      ctrl: new AbortController(),
      async run(id) {
        patch(id, { status: 'uploading' });
        const song = await local.exportSong(songId);
        const known = new Set(useLibrary.getState().tags.map((t) => t.id));
        let cloudId: string | undefined;
        try {
          let before = 0;
          const newIds = new Map<string, string>();
          for (const { version: v, read } of song.versions) {
            stopIfCancelled(job.ctrl.signal);
            const source = await read();
            const { bpm, key, lufs, peakDb, sampleRate, channels } = v;
            const measured: LocalAnalysis = { durationMs: v.durationMs ?? 0, peaks: v.peaks ?? [], analysis: v.analyzed ? { bpm, key, lufs, peakDb, sampleRate, channels } : null };
            const { done, versionId } = await send(
              job,
              source,
              // Always its own song: joining one that's already in the cloud would mix up their notes and details.
              { ...(cloudId ? { trackId: cloudId } : { title: song.track.title, forceNewTrack: true }), exportedAt: v.createdAt },
              v.peaks && v.durationMs ? Promise.resolve(measured) : source.analyze().catch(() => null),
              (sent) => patch(id, { sent: before + sent }),
              () => {},
            );
            cloudId = done.id;
            before += v.sizeBytes;
            newIds.set(v.id, done.duplicateOfVersion ? done.currentVersion!.id : versionId);
            if (v.bpmManual || v.keyManual) await api.patchVersion(cloudId, newIds.get(v.id)!, { ...(v.bpmManual ? { bpm } : {}), ...(v.keyManual ? { key } : {}) });
          }
          if (!cloudId) throw new Error('This song has no file.');
          stopIfCancelled(job.ctrl.signal);
          patch(id, { status: 'finishing', sent: before });
          const t = song.track;
          if (song.cover) await api.uploadCover(cloudId, song.cover.body, song.cover.type);
          for (const n of song.notes) {
            const saved = await api.addNote({ trackId: cloudId, versionId: (n.versionId && newIds.get(n.versionId)) || null, atMs: n.atMs, endMs: n.endMs, kind: n.kind, body: n.body });
            if (n.doneAt != null) await api.updateNote(saved.id, { done: true });
          }
          const current = t.currentVersion && newIds.get(t.currentVersion.id);
          if (current) await api.setCurrentVersion(cloudId, current);
          const track = await api.updateTrack(cloudId, {
            title: t.title,
            tagIds: t.tagIds.filter((x) => known.has(x)),
            notes: t.notes,
            notesStyle: t.notesStyle,
            status: t.statusAuto ? 'auto' : t.status,
            artist: t.artist,
            album: t.album,
            genre: t.genre,
            year: t.year,
          });
          const versions = await api.versions(cloudId);
          const byId = new Map(versions.map((v) => [v.id, v]));
          // Everything is in the cloud: only now let go of the copy here.
          useLibrary.getState().upsertTrack(track);
          onMoved(songId, track, new Map([...newIds].flatMap(([old, now]) => (byId.has(now) ? [[old, byId.get(now)!] as const] : []))));
          // Its stems follow as uploads of their own; until then they stand on their own here.
          const stems = local.tracks().filter((x) => x.parentId === songId);
          for (const x of stems) useLibrary.getState().upsertTrack(await local.setParent(x.id, null));
          useLibrary.getState().removeTrack(songId);
          await local.remove(songId);
          for (const x of stems) get().moveToCloud(x, cloudId);
          if (stemOf) {
            // Undefined: the song already has a stem of this name, and this joined it as a version.
            const filed = await api.setTrackParent(cloudId, stemOf).catch(() => track);
            if (filed) useLibrary.getState().upsertTrack(filed);
            else {
              useLibrary.getState().removeTrack(cloudId);
              refreshSoon();
            }
          }
          useDownloads.getState().sync();
          patch(id, { status: 'done', trackId: track.id });
        } catch (e) {
          // Take back the half-made cloud song; the one on this device is untouched.
          if (cloudId && isLocalSong(songId)) await api.deleteTrack(cloudId).catch(() => {});
          throw e;
        }
      },
    };
    return job;
  };
  const isLocalSong = (id: string) => local.tracks().some((t) => t.id === id);

  async function drain() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const item = get().items.find((i) => i.status === 'queued');
        if (!item) break;
        try {
          await jobs.get(item.id)!.run(item.id);
          makers.delete(item.id);
          jobs.get(item.id)?.source?.dispose?.();
        } catch (e) {
          const job = jobs.get(item.id);
          if (job?.versionId) api.cancelUpload(job.versionId).catch(() => {});
          if ((e as Error).name === 'SourceChanged') {
            makers.delete(item.id);
            set((s) => ({ items: s.items.filter((i) => i.id !== item.id) }));
            job?.source?.onDropped?.('failed');
          } else if (!job?.ctrl.signal.aborted) {
            patch(item.id, { status: 'error', error: e instanceof ApiError ? e.message : (e as Error).message });
            job?.source?.onDropped?.('failed');
          } else job.source?.dispose?.();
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
        const keep = opts?.trackId ? isLocalId(opts.trackId) : !!opts?.local;
        const make = () => (keep ? keepJob(s, opts?.trackId) : uploadJob(s, opts?.trackId));
        makers.set(id, make);
        jobs.set(id, make());
        return { id, name: s.name, size: s.size, sent: 0, status: 'queued', local: keep, key: s.key };
      });
      const keys = new Set(items.map((i) => i.key).filter(Boolean));
      set((s) => ({ items: [...s.items.filter((i) => i.status !== 'error' || !keys.has(i.key)), ...items] }));
      void drain();
      return accepted.length;
    },

    moveToCloud(track, stemOf) {
      const id = `move-${track.id}`;
      if (jobs.has(id)) return;
      makers.set(id, () => moveJob(track.id, stemOf));
      jobs.set(id, moveJob(track.id, stemOf));
      set((s) => ({ items: [...s.items.filter((i) => i.id !== id), { id, name: track.title, size: 0, sent: 0, status: 'queued' }] }));
      void api.versions(track.id).then((vs) => patch(id, { size: vs.reduce((n, v) => n + v.sizeBytes, 0) }), () => {});
      void drain();
    },

    retry(id) {
      const make = makers.get(id);
      if (!make || jobs.has(id)) return;
      jobs.set(id, make());
      patch(id, { status: 'queued', sent: 0, error: undefined });
      void drain();
    },

    cancel(id) {
      const item = get().items.find((i) => i.id === id);
      const job = jobs.get(id) ?? makers.get(id)?.();
      job?.ctrl.abort();
      job?.source?.onDropped?.('cancelled');
      makers.delete(id);
      // One that's running tidies up when it stops.
      if (item && (item.status === 'queued' || item.status === 'error')) {
        jobs.delete(id);
        job?.source?.dispose?.();
      }
      set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    },

    cancelQueued() {
      const queued = new Set(get().items.filter((i) => i.status === 'queued').map((i) => i.id));
      for (const id of queued) {
        jobs.get(id)?.source?.onDropped?.('cancelled');
        jobs.get(id)?.source?.dispose?.();
        jobs.delete(id);
        makers.delete(id);
      }
      set((s) => ({ items: s.items.filter((i) => !queued.has(i.id)) }));
    },

    reset() {
      jobs.forEach((j) => j.ctrl.abort());
      for (const i of get().items) if (i.status === 'queued') jobs.delete(i.id);
      makers.clear();
      set({ items: [] });
    },

    clearFinished() {
      set((s) => ({ items: s.items.filter((i) => i.status === 'queued' || i.status === 'uploading' || i.status === 'finishing') }));
    },
  };
});
