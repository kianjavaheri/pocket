import { nativeUploads, type NativeUpload } from '../../modules/pocket-uploads';
import { AUDIO_EXTENSIONS, type CompleteUploadResponse, type CreateUploadRequest, generalNotes, type Track, type TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { api, API_URL, ApiError, direct } from '@/lib/api';
import { isLocalId, local } from '@/lib/localLibrary';
import { keepHere } from '@/lib/keepHere';
import { outbox } from '@/lib/outbox';
import { sendPart } from '@/lib/sendPart';
import { measureFile } from '@/lib/measure';
import type { Measured, UploadSource } from '@/lib/source';
import { useDownloads } from './downloads';
import { findTrack, replaceInCollections, useLibrary } from './library';
import { ui } from './ui';

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  sent: number;
  status: 'queued' | 'uploading' | 'finishing' | 'done' | 'error';
  error?: string;
  /** The cloud storage has no room for it. */
  full?: boolean;
  trackId?: string;
  versionNumber?: number;
  /** The song already had this exact audio, as `versionNumber`: nothing was added. */
  same?: boolean;
  /** See UploadSource.key. */
  key?: string;
  /** Kept on this device, not uploaded. */
  local?: boolean;
  /** Filed under this song as a stem. */
  stemOf?: string;
}

interface StemOpts {
  /** Add them to this song as stems, whatever they're called. */
  stemOf?: string;
  /** For files that are, or turn out to be, stems: the version of the song a file of this name was made for, if it isn't up to Pocket. */
  madeFor?: (filename: string) => string | undefined;
}

interface UploadsState {
  items: UploadItem[];
  /** `local`: keep them only on this device. A new version always goes where its song is. */
  enqueue(sources: UploadSource[], opts?: { trackId?: string; local?: boolean } & StemOpts): number;
  /** Upload a song kept on this device (every version, its notes, cover and details), then drop the local copy. */
  moveToCloud(track: Track, stemOf?: string): void;
  /** Bring a song from the cloud here with everything it has, then take it out of the cloud. */
  keepHere(track: Track): void;
  /** Try a failed one again. */
  retry(id: string): void;
  cancel(id: string): void;
  /** Drop everything still waiting (not the one in flight). */
  cancelQueued(): void;
  clearFinished(): void;
  /** iPhone: shows uploads iOS carried on with while Pocket was closed. */
  resume(): Promise<void>;
  /** Signed out: stop everything, so nothing lands in the next account. */
  reset(): void;
}

interface Job {
  source?: UploadSource;
  ctrl: AbortController;
  /** The upload in flight, to cancel on the server if it stops. */
  versionId?: string;
  /** 'handed over': iOS uploads it from here (see modules/pocket-uploads) and `onNative` hears how it goes. */
  run(id: string): Promise<void | 'handed over'>;
}

/** Called after a song moved to the cloud, or from there to only this device, with its new self and each old version id's new version. */
type Moved = (oldId: string, track: Track, versions: Map<string, TrackVersion>) => void;
let onMoved: Moved = () => {};
export const setOnMoved = (fn: Moved) => void (onMoved = fn);

type UploadTo = Pick<CreateUploadRequest, 'trackId' | 'title' | 'forceNewTrack' | 'exportedAt' | 'madeFor'>;

const PART_CONCURRENCY = 3;

const body = (a: Measured) => ({ durationMs: a.durationMs ?? null, peaks: a.peaks ?? null, analysis: a.analysis ?? null, bars: a.bars ?? null });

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
    req: UploadTo,
    analysis: Promise<Measured>,
    onSent: (bytes: number) => void,
    onFinishing: () => void,
    stemOf?: string,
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
    const a = body(await analysis);
    const done = await sturdy(ctrl.signal, () =>
      api.completeUpload(init.versionId, { parts, ...a, stemOf }),
    );
    job.versionId = undefined;
    return { done, versionId: init.versionId, versionNumber: init.versionNumber };
  }

  const uploadJob = (source: UploadSource, trackId?: string, { stemOf, madeFor }: StemOpts = {}): Job => {
    const job: Job = {
      source,
      ctrl: new AbortController(),
      async run(id) {
        patch(id, { status: 'uploading' });
        await source.prepare?.();
        // Decode for waveform, duration, tempo/key/loudness in parallel with the upload.
        const analysis = measureFile(source);
        const place = trackId || stemOf ? undefined : await source.place?.();
        const into = trackId ?? place?.trackId;
        // A new export of a song that's only on this device stays here with it.
        if (into && isLocalId(into)) return keepJob(source, into).run(id);
        const newSong = place?.newSong ?? source.newSong;
        const req = { trackId: into, exportedAt: source.exportedAt, madeFor: madeFor?.(source.name), ...(stemOf ? { forceNewTrack: true } : newSong && !into ? { title: newSong, forceNewTrack: true } : {}) };
        if (nativeUploads && source.uri) {
          await handOver(id, job, source, req, analysis, stemOf);
          return 'handed over';
        }
        const { done, versionNumber } = await send(
          job,
          source,
          req,
          analysis,
          (sent) => patch(id, { sent }),
          () => patch(id, { status: 'finishing', sent: source.size }),
          stemOf,
        );
        landed(id, done, versionNumber, source.quiet);
        source.onUploaded?.(done);
      },
    };
    return job;
  };

  /** An upload is in the library now. */
  const landed = (id: string, done: CompleteUploadResponse, versionNumber?: number, quiet?: boolean) => {
    const { duplicateOfVersion, uploadedVersionNumber, ...track } = done;
    useLibrary.getState().upsertTrack(track);
    useDownloads.getState().sync();
    if (duplicateOfVersion && !quiet) ui.toast(`Same audio as v${duplicateOfVersion}, skipped`);
    const song = track.parentId ? findTrack(useLibrary.getState(), track.parentId) : undefined;
    patch(id, { status: 'done', trackId: track.id, versionNumber: duplicateOfVersion ?? uploadedVersionNumber ?? versionNumber, same: !!duplicateOfVersion, stemOf: song?.title });
    // A new song can adopt stems uploaded before it; pick up the regrouping once things settle.
    if (!track.parentId) refreshSoon();
  };

  // ---- iPhone: iOS does the sending, so it goes on with the phone locked or Pocket closed.

  /** Uploads iOS has, by item id, with their id on the server. */
  const handed = new Map<string, string>();

  async function handOver(id: string, job: Job, source: UploadSource, req: UploadTo, analysis: Promise<Measured>, stemOf?: string) {
    const { signal } = job.ctrl;
    const init = await sturdy(signal, () => api.createUpload({ filename: source.name, sizeBytes: source.size, mime: source.mime, ...req }));
    job.versionId = init.versionId;
    const a = await analysis;
    stopIfCancelled(signal);
    const complete = JSON.stringify({ ...body(a), stemOf });
    handed.set(id, init.versionId);
    try {
      await nativeUploads!.start(id, init.versionId, source.name, source.uri!, init.partSize, API_URL, complete, JSON.stringify({ versionNumber: init.versionNumber }));
    } catch (e) {
      handed.delete(id);
      throw e;
    }
    job.versionId = undefined;
    // Cancelled while it was being copied.
    if (signal.aborted) stopNative(id);
  }

  function stopNative(id: string) {
    const versionId = handed.get(id);
    handed.delete(id);
    void nativeUploads?.remove(id);
    if (versionId) api.cancelUpload(versionId).catch(() => {});
  }

  /** News about an upload iOS has. */
  function onNative(u: NativeUpload) {
    if (!handed.has(u.id)) return;
    if (u.state === 'sending') return patch(u.id, { status: 'uploading', sent: u.sent, error: undefined });
    if (u.state === 'finishing') return patch(u.id, { status: 'finishing', sent: u.size });
    if (u.state === 'failed') return patch(u.id, { status: 'error', error: u.error });
    handed.delete(u.id);
    void nativeUploads?.remove(u.id);
    try {
      if (!u.result) throw new Error('No answer');
      landed(u.id, outbox.track(JSON.parse(u.result) as CompleteUploadResponse), (JSON.parse(u.meta) as { versionNumber?: number }).versionNumber);
    } catch {
      // It's there, but the answer didn't make it here.
      patch(u.id, { status: 'done' });
      refreshSoon();
    }
    clearDoneSoon();
  }
  nativeUploads?.addListener('onChange', onNative);

  /** Successful uploads leave the list after a moment. */
  const clearDoneSoon = () => setTimeout(() => set((s) => ({ items: s.items.filter((i) => i.status !== 'done' || jobs.has(i.id)) })), 4000);

  const keepJob = (source: UploadSource, trackId?: string, { stemOf, madeFor }: StemOpts = {}): Job => ({
    source,
    ctrl: new AbortController(),
    async run(id) {
      patch(id, { status: 'finishing', local: true });
      const { track, versionNumber, duplicateOfVersion, filed } = await local.add(source, await measureFile(source), trackId, { stemOf, madeFor: madeFor?.(source.name) });
      [track, ...(filed ?? [])].forEach(useLibrary.getState().upsertTrack);
      if (duplicateOfVersion) ui.toast(`Same audio as v${duplicateOfVersion}, skipped`);
      patch(id, { status: 'done', trackId: track.id, versionNumber, same: !!duplicateOfVersion });
      source.onUploaded?.(track);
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
            const measured: Measured = { durationMs: v.durationMs ?? 0, peaks: v.peaks ?? [], analysis: v.analyzed ? { bpm, key, lufs, peakDb, sampleRate, channels } : null, bars: v.bars };
            const { done, versionId } = await send(
              job,
              source,
              // Always its own song: joining one that's already in the cloud would mix up their notes and details.
              { ...(cloudId ? { trackId: cloudId } : { title: song.track.title, forceNewTrack: true }), exportedAt: v.createdAt },
              v.peaks && v.durationMs ? Promise.resolve(measured) : measureFile(source),
              (sent) => patch(id, { sent: before + sent }),
              () => {},
            );
            cloudId = done.id;
            before += v.sizeBytes;
            newIds.set(v.id, done.duplicateOfVersion ? done.currentVersion!.id : versionId);
            if (v.bpmManual || v.keyManual || v.bars || v.label || v.name || v.madeFor || v.flares?.length) await direct.patchVersion(cloudId, newIds.get(v.id)!, { ...(v.bpmManual ? { bpm } : {}), ...(v.keyManual ? { key } : {}), ...(v.bars ? { bars: v.bars } : {}), ...(v.label ? { label: v.label } : {}), ...(v.name ? { name: v.name } : {}), ...(v.madeFor ? { madeFor: v.madeFor } : {}), ...(v.flares?.length ? { flares: v.flares } : {}) });
          }
          if (!cloudId) throw new Error('This song has no file.');
          stopIfCancelled(job.ctrl.signal);
          patch(id, { status: 'finishing', sent: before });
          const t = song.track;
          if (song.cover) await api.uploadCover(cloudId, song.cover.body, song.cover.type);
          for (const n of song.notes) {
            const saved = await direct.addNote({ trackId: cloudId, versionId: (n.versionId && newIds.get(n.versionId)) || null, atMs: n.atMs, endMs: n.endMs, kind: n.kind, body: n.body });
            if (n.doneAt != null) await direct.updateNote(saved.id, { done: true });
          }
          const current = t.currentVersion && newIds.get(t.currentVersion.id);
          if (current) await api.setCurrentVersion(cloudId, current);
          const track = await direct.updateTrack(cloudId, {
            title: t.title,
            tagIds: t.tagIds.filter((x) => known.has(x)),
            notesText: generalNotes(t).text,
            notesBullets: generalNotes(t).bullets,
            notesStyle: t.notesStyle,
            status: t.statusAuto ? 'auto' : t.status,
            artist: t.artist,
            album: t.album,
            genre: t.genre,
            year: t.year,
            producer: t.producer,
            vocalist: t.vocalist,
            samples: t.samples,
            ...(t.favoriteAt ? { favoriteAt: t.favoriteAt } : null),
          });
          await replaceInCollections(songId, cloudId);
          const versions = await api.versions(cloudId);
          const byId = new Map(versions.map((v) => [v.id, v]));
          // Everything is in the cloud: only now let go of the copy here.
          useLibrary.getState().upsertTrack(track);
          onMoved(songId, track, new Map([...newIds].flatMap(([old, now]) => (byId.has(now) ? [[old, byId.get(now)!] as const] : []))));
          // Its stems follow as uploads of their own; until then they stand on their own here.
          const stems = local.tracks().filter((x) => x.parentId === songId);
          for (const f of await local.stemFiles(songId)) {
            const madeFor = f.madeFor && newIds.get(f.madeFor);
            if (madeFor) await local.patchVersion(f.trackId, f.id, { madeFor });
          }
          for (const x of stems) useLibrary.getState().upsertTrack(await local.setParent(x.id, null));
          useLibrary.getState().removeTrack(songId);
          await local.movedAway(songId);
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
          if (cloudId && isLocalSong(songId)) await api.deleteTrack(cloudId, true).catch(() => {});
          throw e;
        }
      },
    };
    return job;
  };
  const keepHereJob = (songId: string): Job => {
    const job: Job = {
      ctrl: new AbortController(),
      async run(id) {
        const song = findTrack(useLibrary.getState(), songId);
        if (!song) return patch(id, { status: 'done' });
        patch(id, { status: 'uploading' });
        const done = await keepHere(song, job.ctrl.signal, (sent, size) => patch(id, { sent, size, ...(sent === size ? { status: 'finishing' as const } : {}) }));
        const lib = useLibrary.getState();
        for (const { from, taken } of done) {
          lib.upsertTrack(taken.track);
          const byId = new Map(taken.versions.map((v) => [v.id, v]));
          onMoved(from, taken.track, new Map([...taken.ids].map(([old, now]) => [old, byId.get(now)!])));
        }
        lib.removeTrack(songId);
        useDownloads.getState().sync();
        patch(id, { status: 'done', trackId: done[0]!.taken.track.id });
      },
    };
    return job;
  };

  const isLocalSong = (id: string) => local.tracks().some((t) => t.id === id);

  async function drain() {
    if (running) return;
    running = true;
    // Locking the phone right after picking files: time to hand them all to iOS.
    nativeUploads?.stayAwake(true);
    try {
      for (;;) {
        const item = get().items.find((i) => i.status === 'queued');
        if (!item) break;
        try {
          const how = await jobs.get(item.id)!.run(item.id);
          makers.delete(item.id);
          jobs.get(item.id)?.source?.dispose?.();
          if (how === 'handed over') continue;
        } catch (e) {
          const job = jobs.get(item.id);
          if (job?.versionId) api.cancelUpload(job.versionId).catch(() => {});
          if ((e as Error).name === 'SourceChanged') {
            makers.delete(item.id);
            set((s) => ({ items: s.items.filter((i) => i.id !== item.id) }));
            job?.source?.onDropped?.('failed');
          } else if (!job?.ctrl.signal.aborted) {
            patch(item.id, { status: 'error', error: e instanceof ApiError ? e.message : (e as Error).message, full: e instanceof ApiError && e.code === 'storage_full' });
            job?.source?.onDropped?.('failed');
          } else job.source?.dispose?.();
        } finally {
          jobs.delete(item.id);
        }
      }
    } finally {
      running = false;
      nativeUploads?.stayAwake(false);
    }
    clearDoneSoon();
  }

  return {
    items: [],

    enqueue(sources, opts) {
      const accepted = sources.filter((s) => isAudioFile(s.name));
      const items: UploadItem[] = accepted.map((s) => {
        const id = Math.random().toString(36).slice(2);
        const home = opts?.trackId ?? opts?.stemOf;
        const keep = home ? isLocalId(home) : !!opts?.local;
        const make = () => (keep ? keepJob(s, opts?.trackId, opts) : uploadJob(s, opts?.trackId, opts));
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

    keepHere(track) {
      const id = `keep-${track.id}`;
      if (jobs.has(id)) return;
      const make = () => keepHereJob(track.id);
      makers.set(id, make);
      jobs.set(id, make());
      set((s) => ({ items: [...s.items.filter((i) => i.id !== id), { id, name: track.title, size: 0, sent: 0, status: 'queued', local: true }] }));
      void drain();
    },

    async resume() {
      if (!nativeUploads) return;
      const list = await nativeUploads.jobs().catch(() => []);
      if (!useLibrary.getState().userId) return;
      const known = new Set(get().items.map((i) => i.id));
      for (const u of list) handed.set(u.id, u.versionId);
      const news = list.filter((u) => !known.has(u.id)).map((u): UploadItem => ({ id: u.id, name: u.name, size: u.size, sent: u.sent, status: 'uploading' }));
      if (news.length) set((s) => ({ items: [...news, ...s.items] }));
      list.forEach(onNative);
    },

    retry(id) {
      if (handed.has(id)) {
        patch(id, { status: 'uploading', sent: 0, error: undefined });
        return void nativeUploads?.retry(id);
      }
      const make = makers.get(id);
      if (!make || jobs.has(id)) return;
      jobs.set(id, make());
      patch(id, { status: 'queued', sent: 0, error: undefined, full: undefined });
      void drain();
    },

    cancel(id) {
      const item = get().items.find((i) => i.id === id);
      if (handed.has(id) && !jobs.has(id)) stopNative(id);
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
      // The ones iOS has are taken back too.
      handed.clear();
      void nativeUploads?.removeAll();
      set({ items: [] });
    },

    clearFinished() {
      set((s) => ({ items: s.items.filter((i) => i.status === 'queued' || i.status === 'uploading' || i.status === 'finishing') }));
    },
  };
});
