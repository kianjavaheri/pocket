// The files in the editor: opened once, kept in memory while a clip (or an undo step) needs them.
import { gridOf, readWavBars } from '@shared/bars';
import type { EditSource } from '@shared/edit';
import { stripAudioExt, type Track, type TrackVersion } from '@shared/types';
import { samplesOf } from '@shared/wav';

import { api } from '@/lib/api';
import { fetchSong, openAudio, openVideo } from '@/lib/wavFiles';
import { type OpenFile, VIDEO_EXTENSIONS } from '@/lib/wavFiles.types';
import { useLibrary } from '@/stores/library';
import { isAudioFile } from '@/stores/uploads';
import { tints } from '@/theme';

/** Loudest and quietest spot of every `step` samples, for drawing. */
export interface Peaks {
  step: number;
  min: Float32Array;
  max: Float32Array;
}

export interface Source extends EditSource {
  file: OpenFile;
  /** What it was opened from, and what that was called: saved with the project. */
  original: File;
  buffer: AudioBuffer;
  /** From close up to far away. */
  peaks: [Peaks, Peaks];
  color: string;
  /** Its picture. */
  video: { url: string; el: HTMLVideoElement } | null;
  /** The song in Pocket it came from. */
  song: { id: string; version: TrackVersion } | null;
}

/** All of a project's sound is decoded in memory: about 10 MB a minute. */
const MAX_TOTAL_MINUTES = 60;

/** What a saved project remembers about a file, besides the file itself. */
export interface SavedSource {
  id: string;
  name: string;
  color: string;
  rate: number;
  timed: EditSource['timed'];
  song: Source['song'];
  file: { name: string; type: string; size: number };
}

const all = new Map<string, Source>();
let count = 0;
export const sourceOf = (id: string): Source => {
  const s = all.get(id);
  if (!s) throw new Error('That file isn’t open any more.');
  return s;
};
export const channelsOf = (s: Source) => Array.from({ length: s.buffer.numberOfChannels }, (_, c) => s.buffer.getChannelData(c));

export function letGo(id: string) {
  const s = all.get(id);
  if (!s) return;
  all.delete(id);
  s.file.dispose();
  if (s.video) {
    s.video.el.remove();
    s.video.el.removeAttribute('src');
    URL.revokeObjectURL(s.video.url);
  }
}
/** Lets go of every file that nothing refers to any more. */
export function keepOnly(ids: Set<string>) {
  for (const id of [...all.keys()]) if (!ids.has(id)) letGo(id);
}

const breathe = () => new Promise((r) => setTimeout(r, 0));
export const isVideo = (f: File) => f.type.startsWith('video/') || VIDEO_EXTENSIONS.includes(f.name.split('.').pop()?.toLowerCase() ?? '');
export const canOpen = (f: File) => isVideo(f) || isAudioFile(f.name) || f.type.startsWith('audio/');

export async function openDropped(f: File): Promise<Source> {
  const file = isVideo(f) ? await openVideo({ name: f.name, size: f.size, file: f }) : await openAudio(f);
  if (isVideo(f)) return finish(f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), file, { original: f });
  const bars = await readWavBars(f.size, async (a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer())).catch(() => null);
  return finish(stripAudioExt(f.name), file, { original: f, timed: bars && { bpm: null, bpmManual: false, bars } });
}

export async function openFromLibrary(track: Track, version: TrackVersion): Promise<Source> {
  await useLibrary.getState().ensureFresh();
  // The link to the audio may have run out since the list was loaded.
  const now = (await api.versions(track.id).catch(() => [])).find((v) => v.id === version.id) ?? version;
  const name = track.versionCount > 1 && now.id !== track.currentVersion?.id ? `${track.title} v${now.versionNumber}` : track.title;
  const blob = await fetchSong(now);
  const original = new File([blob], now.filename, { type: blob.type });
  return finish(name, await openAudio(original, now.durationMs), { original, timed: now, song: { id: track.id, version: now } });
}

/** A file of a saved project, back under the same id so its clips find it. */
export async function reopen(s: SavedSource, blob: Blob): Promise<Source> {
  const original = new File([blob], s.file.name, { type: s.file.type });
  const file = isVideo(original) ? await openVideo({ name: original.name, size: original.size, file: original }) : await openAudio(original);
  return finish(s.name, file, { original, timed: s.timed, song: s.song }, s);
}
export const toSave = (s: Source): SavedSource => ({ id: s.id, name: s.name, color: s.color, rate: s.rate, timed: s.timed, song: s.song, file: { name: s.original.name, type: s.original.type, size: s.original.size } });

async function finish(name: string, file: OpenFile, more: { original: File; timed?: EditSource['timed']; song?: Source['song'] }, as?: { id: string; color: string }): Promise<Source> {
  const { rate, frames } = file.wav;
  if (!frames) throw new Error('There’s no sound in this file.');
  const minutes = [...all.values()].reduce((t, s) => t + s.frames / s.rate / 60, frames / rate / 60);
  if (minutes > MAX_TOTAL_MINUTES) {
    file.dispose();
    throw new Error(`The editor holds up to ${MAX_TOTAL_MINUTES} minutes of sound at a time.`);
  }
  const channels = await samplesOf(file, breathe);
  const buffer = new AudioBuffer({ length: frames, numberOfChannels: channels.length, sampleRate: rate });
  channels.forEach((c, i) => buffer.copyToChannel(c, i));
  const near = peaksOf(channels, 128);
  await breathe();
  const source: Source = {
    // Saved with the project: never the same as one in another project.
    id: as?.id ?? `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || 'Untitled',
    rate,
    frames,
    timed: more.timed ?? null,
    file,
    original: more.original,
    buffer,
    peaks: [near, coarser(near, 16)],
    color: as?.color ?? tints[(++count * 3) % tints.length]!,
    video: isVideo(more.original) ? pictureOf(more.original) : null,
    song: more.song ?? null,
  };
  all.set(source.id, source);
  return source;
}

function pictureOf(f: File): Source['video'] {
  const el = document.createElement('video');
  // Chrome only plays a .mov when it's called an MP4 (they're nearly the same thing).
  const url = URL.createObjectURL(/\.(mov|m4v)$/i.test(f.name) || f.type === 'video/quicktime' ? f.slice(0, f.size, 'video/mp4') : f);
  el.src = url;
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  return { url, el };
}

function peaksOf(channels: Float32Array[], step: number): Peaks {
  const n = Math.ceil(channels[0]!.length / step);
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  for (const c of channels) {
    for (let b = 0, i = 0; b < n; b++) {
      let lo = min[b]!;
      let hi = max[b]!;
      for (const end = Math.min(c.length, i + step); i < end; i++) {
        const v = c[i]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      min[b] = lo;
      max[b] = hi;
    }
  }
  return { step, min, max };
}

function coarser(p: Peaks, by: number): Peaks {
  const n = Math.ceil(p.min.length / by);
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  for (let i = 0; i < p.min.length; i++) {
    const b = Math.floor(i / by);
    min[b] = Math.min(min[b]!, p.min[i]!);
    max[b] = Math.max(max[b]!, p.max[i]!);
  }
  return { step: p.step * by, min, max };
}

export const hasBars = (s: EditSource) => !!gridOf(s.timed) || !!s.timed?.bars?.markers.length;
