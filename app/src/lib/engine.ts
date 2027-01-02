// iPhone: AVAudioEngine (modules/pocket-player) playing local files. Streams are downloaded once
// into a cache on first play, so every seek, loop and A/B switch after that is instant.
import { Directory, File, Paths } from 'expo-file-system';

import { nativePlayer } from '../../modules/pocket-player';
import { useDownloads } from '@/stores/downloads';
import type { Engine, EngineSource } from './engine.types';

const CACHE_BYTES = 1.5 * 1024 ** 3;
const extOf = (filename: string) => (filename.split('.').pop() ?? 'audio').toLowerCase();

const cacheDir = () => {
  const d = new Directory(Paths.cache, 'stream');
  if (!d.exists) d.create({ idempotent: true, intermediates: true });
  return d;
};

const pending = new Map<string, Promise<string>>();

function cached(src: EngineSource): string | null {
  if (src.url.startsWith('file:')) return src.url; // kept only on this phone
  const offline = useDownloads.getState().localUri(src.id);
  if (offline) return offline;
  const f = new File(cacheDir(), `${src.id}.${extOf(src.filename)}`);
  return f.exists ? f.uri : null;
}

const cacheFiles = () =>
  cacheDir()
    .list()
    .filter((e): e is File => e instanceof File && !e.name.endsWith('.part'));

/** Space taken by songs kept after streaming them. */
export const streamCacheBytes = () => cacheFiles().reduce((n, f) => n + (f.size ?? 0), 0);

/** Removes them, except the one that's playing (`keepId`). They stream again when played. */
export function clearStreamCache(keepId?: string) {
  for (const f of cacheFiles()) if (!keepId || !f.name.startsWith(`${keepId}.`)) f.delete();
}

/** Oldest-first eviction once the cache passes its budget (never the file just fetched). */
function prune(keep: string) {
  const files = cacheFiles().sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
  let total = 0;
  for (const f of files) {
    total += f.size ?? 0;
    if (total > CACHE_BYTES && f.uri !== keep) f.delete();
  }
}

function localPath(src: EngineSource): Promise<string> {
  const hit = cached(src);
  if (hit) return Promise.resolve(hit);
  let job = pending.get(src.id);
  if (!job) {
    job = (async () => {
      const dir = cacheDir();
      const part = new File(dir, `${src.id}.part`);
      if (part.exists) part.delete();
      const file = await File.createDownloadTask(src.url, part, { sessionType: 'foreground' }).downloadAsync(); // background sessions wait forever when offline
      if (!file) throw new Error('Download cancelled');
      const final = new File(dir, `${src.id}.${extOf(src.filename)}`);
      if (final.exists) final.delete();
      await file.move(final);
      prune(final.uri);
      return final.uri;
    })().finally(() => pending.delete(src.id));
    pending.set(src.id, job);
  }
  return job;
}

/** Bumped by every load and stop: a slow download that finishes after a newer one must not take over the player. */
let loads = 0;

const call = (p: Promise<unknown> | undefined) => void p?.catch(() => {});

export const engine: Engine = {
  unlock() {},
  async prepare(src) {
    await localPath(src);
  },
  async load(src, at, loop) {
    if (!nativePlayer) throw new Error('This build has no audio engine. Rebuild the app.');
    const my = ++loads;
    const uri = await localPath(src);
    if (my !== loads) throw new Error('Replaced by a newer load');
    return nativePlayer.load(uri, at, loop?.start ?? null, loop?.end ?? null);
  },
  play: () => call(nativePlayer?.play()),
  pause: () => call(nativePlayer?.pause()),
  seek: (s) => call(nativePlayer?.seek(s)),
  setLoop: (l) => call(nativePlayer?.setLoop(l?.start ?? null, l?.end ?? null)),
  setVolume: (v) => call(nativePlayer?.setVolume(v)),
  setSpeed: (speed, keepPitch) => call(nativePlayer?.setSpeed?.(speed, keepPitch)),
  stop() {
    loads++;
    call(nativePlayer?.stop());
  },
  async status() {
    const s = await nativePlayer?.status();
    return { position: s?.position ?? 0, playing: s?.playing ?? false };
  },
  setNowPlaying(meta, canNext, canPrevious) {
    const m: Record<string, string> = { title: meta.title, artist: meta.artist, album: meta.album };
    if (meta.artworkUrl) m.artworkUrl = meta.artworkUrl;
    call(nativePlayer?.setNowPlaying(m, canNext, canPrevious));
  },
  localFile(id) {
    const offline = useDownloads.getState().localUri(id);
    if (offline) return offline;
    const hit = cacheDir()
      .list()
      .find((e) => e instanceof File && e.name.startsWith(`${id}.`) && !e.name.endsWith('.part'));
    return hit?.uri ?? null;
  },
  onEnded: (cb) => void nativePlayer?.addListener('onEnded', cb),
  onRemote: (cb) => void nativePlayer?.addListener('onRemote', cb),
  onState: (cb) => void nativePlayer?.addListener('onState', (e) => cb(e.playing)),
};
