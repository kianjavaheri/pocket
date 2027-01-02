// iPhone: the files in the editor. They stay on disk (EditMixer.swift reads them as it plays); only how
// loud they are over time is in memory. sources.ts does it everywhere else.
import { readWavBars } from '@shared/bars';
import type { EditSource } from '@shared/edit';
import { stripAudioExt, type Track, type TrackVersion, versionTag } from '@shared/types';

import { api } from '@/lib/api';
import { extOf, fromUri } from '@/lib/source';
import { atRate, atSpeed, openLocal, songFile } from '@/lib/wavFiles';
import { type OpenFile, VIDEO_EXTENSIONS } from '@/lib/wavFiles.types';
import { isAudioFile } from '@/stores/uploads';
import { useLibrary } from '@/stores/library';
import { tints } from '@/theme';
import { loudnessOf } from '../../../modules/pocket-analysis';
import type { SavedSource } from './sources';

export type { SavedSource };

/** A file on this phone, picked or from a project. */
export interface LocalFile {
  uri: string;
  name: string;
  type: string;
  size: number;
  dispose?: () => void;
}

export interface Source extends EditSource {
  file: OpenFile;
  original: LocalFile;
  loud: Uint8Array;
  color: string;
  video: null;
  song: { id: string; version: TrackVersion } | null;
  /** The same at other rates, for next to files that have one, and at other speeds. */
  rates: Map<string, Promise<{ uri: string; dispose: () => void }>>;
}

const MAX_TOTAL_MINUTES = 60;
export const LOUD_RATE = 100;
export const loudOf = (s: Source) => s.loud;

const all = new Map<string, Source>();
let count = 0;
export const sourceOf = (id: string): Source => {
  const s = all.get(id);
  if (!s) throw new Error('That file isn’t open any more.');
  return s;
};
/** The sound itself isn't in memory here. */
export const channelsOf = (_s: Source): Float32Array[] => [];
export const isSilent = (s: Source) => s.loud.every((v) => !v);

/** Made files that are kept though nothing uses them (for an undo). They're bigger than the song's own. */
const SPARE = 3;
/** Its sound at this rate and speed, as a file. */
export async function fileAt(s: Source, rate: number, speed = 1, keepPitch = false): Promise<string> {
  if (rate === s.rate && speed === 1) return s.file.uri!;
  const key = speed === 1 ? `${rate}` : `${rate} ${speed} ${keepPitch}`;
  let made = s.rates.get(key);
  if (!made) {
    made = speed === 1 ? atRate(s.file.uri!, rate) : atSpeed(s.file.uri!, rate, speed, keepPitch);
    made.catch(() => s.rates.delete(key));
  }
  // (The one used last is the last to go.)
  s.rates.delete(key);
  s.rates.set(key, made);
  const { uri } = await made;
  return uri;
}
/** Throws the oldest ones away, never one of `used`. */
export function tidyFiles(ids: string[], used: Set<string>) {
  for (const s of new Set(ids.map(sourceOf))) {
    const keys = [...s.rates.keys()];
    for (const key of keys.slice(0, -SPARE)) {
      const made = s.rates.get(key)!;
      void made.then((f) => {
        if (used.has(f.uri) || s.rates.get(key) !== made) return;
        s.rates.delete(key);
        f.dispose();
      }, () => {});
    }
  }
}

let saving: Promise<unknown> = Promise.resolve();
/** Files are only deleted once the project they're in is saved: that copies them. */
export const holdFiles = (until: Promise<unknown>) => {
  saving = until;
};

export function letGo(id: string) {
  const s = all.get(id);
  if (!s) return;
  all.delete(id);
  const gone = () => {
    s.file.dispose();
    s.original.dispose?.();
    for (const r of s.rates.values()) void r.then((f) => f.dispose()).catch(() => {});
  };
  void saving.then(gone, gone);
}
export function keepOnly(ids: Set<string>) {
  for (const id of [...all.keys()]) if (!ids.has(id)) letGo(id);
}

export const isVideo = (f: Pick<LocalFile, 'name' | 'type'>) => f.type.startsWith('video/') || VIDEO_EXTENSIONS.includes(extOf(f.name));
export const canOpen = (f: LocalFile) => isVideo(f) || isAudioFile(f.name) || f.type.startsWith('audio/');

const barsIn = async (f: LocalFile) => {
  const { readChunk } = fromUri(f.uri, f.name, f.type, f.size);
  return readWavBars(f.size, async (a, b) => (await readChunk(a, b)) as Uint8Array).catch(() => null);
};

export async function openDropped(f: LocalFile): Promise<Source> {
  const file = await openLocal(f.uri, isVideo(f) ? 16 : 24);
  if (isVideo(f)) return finish(f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), file, { original: f });
  const bars = await barsIn(f);
  return finish(stripAudioExt(f.name), file, { original: f, timed: bars && { bpm: null, bpmManual: false, bars } });
}

export async function openFromLibrary(track: Track, version: TrackVersion): Promise<Source> {
  await useLibrary.getState().ensureFresh();
  // The link to the audio may have run out since the list was loaded.
  const now = (await api.versions(track.id).catch(() => [])).find((v) => v.id === version.id) ?? version;
  const name = track.versionCount > 1 && now.id !== track.currentVersion?.id ? `${track.title} ${versionTag(now)}` : track.title;
  const { uri, dispose } = await songFile(now);
  const original = { uri, dispose, name: now.filename, type: 'audio/*', size: fromUri(uri, now.filename, undefined).size };
  return finish(name, await openLocal(uri), { original, timed: now, song: { id: track.id, version: now } });
}

/** A file of a saved project, back under the same id so its clips find it. */
export async function reopen(s: SavedSource, original: LocalFile): Promise<Source> {
  return finish(s.name, await openLocal(original.uri, isVideo(original) ? 16 : 24), { original, timed: s.timed, song: s.song }, s);
}
export const toSave = async (s: Source): Promise<SavedSource> => ({
  id: s.id,
  name: s.name,
  color: s.color,
  rate: s.rate,
  timed: s.timed,
  song: s.song,
  file: { name: s.original.name, type: s.original.type, size: s.original.size },
  frames: s.frames,
  shape: shapeOf(s.loud),
  poster: null,
});

async function finish(name: string, file: OpenFile, more: { original: LocalFile; timed?: EditSource['timed']; song?: Source['song'] }, as?: SavedSource): Promise<Source> {
  const { rate, frames } = file.wav;
  try {
    if (!frames) throw new Error('There’s no sound in this file.');
    const minutes = [...all.values()].reduce((t, s) => t + s.frames / s.rate / 60, frames / rate / 60);
    if (minutes > MAX_TOTAL_MINUTES) throw new Error(`The editor holds up to ${MAX_TOTAL_MINUTES} minutes of sound at a time.`);
    const source: Source = {
      id: as?.id ?? `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim() || 'Untitled',
      rate,
      frames,
      timed: more.timed ?? null,
      file,
      original: more.original,
      loud: await loudnessOf(file.uri!, LOUD_RATE),
      color: as?.color ?? tints[(++count * 3) % tints.length]!,
      video: null,
      song: more.song ?? null,
      rates: new Map(),
    };
    all.set(source.id, source);
    return source;
  } catch (e) {
    file.dispose();
    throw e;
  }
}

const SHAPE = 1200;
/** 0 to 100, for the project's card. */
function shapeOf(loud: Uint8Array): number[] {
  const n = Math.min(SHAPE, loud.length);
  const out = new Array<number>(n).fill(0);
  loud.forEach((v, i) => {
    const b = Math.min(n - 1, Math.floor((i / loud.length) * n));
    out[b] = Math.max(out[b]!, Math.round((v / 255) * 100));
  });
  return out;
}
