// Desktop + browser: Web Audio. Each version is fetched and decoded once into an AudioBuffer, so
// seeks start from memory (a few ms, with a tiny crossfade so jumps don't click) and the loop is
// AudioBufferSourceNode's own loopStart/loopEnd: sample-accurate, no timers, no seeking.
import { stretch } from '@shared/speed';

import { breather, bufferOf } from './breathe';
import { isDesktop } from './desktop';
import { isTouchBrowser } from './device';
import type { Engine, EngineLoop, EngineSource, RemoteCommand } from './engine.types';

/** Decoded audio is ~10 MB per stereo minute; keep a few tracks (current, next, A/B partner). */
const CACHE_BYTES = (isDesktop ? 900 : 350) * 1024 ** 2;
const FADE = 0.006;
/**
 * The connection to the speakers is only kept this long after the sound stops. The Mac app's web view
 * switches an idle one off (after sleep, for instance), and it then comes back silent: the clock runs, nothing
 * is heard. A new one always works, so an old one is never reused.
 */
const REST_MS = 20_000;
/** Clocks further apart than this while playing: the computer slept, or the sound stalled. */
const STALL_MS = 2500;

type Entry = { promise: Promise<AudioBuffer>; buffer?: AudioBuffer; used: number };

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/** Sample rate songs are decoded at. Stays the same when `ctx` is replaced, so decoded songs still fit. */
let rate = 0;
/** When `ctx` was last needed (wall clock: timers and the audio clock stand still while the computer sleeps). */
let lastUsed = 0;
let resting: ReturnType<typeof setTimeout> | null = null;
/** Loads on their way. They were started by a click, which is what lets their `ctx` make sound. */
let loading = 0;
/** Both clocks at the last check while playing, and whether a stall was already answered with a new `ctx`. */
let pulse: { wall: number; audio: number; revived: boolean } | null = null;
let volume = 1;
const buffers = new Map<string, Entry>();

let current: { id: string; buffer: AudioBuffer } | null = null;
let voice: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
let playing = false;
/** Position (s) at `startedAt` (context time) while playing; the position itself while paused. */
let offset = 0;
let startedAt = 0;
let loop: EngineLoop | null = null;
/** The speed that was asked for. */
let asked = { speed: 1, keepPitch: false };
/**
 * What plays: seconds of the song per second, and with the pitch kept the song worked out at that speed (`stretched`), which is
 * played as it is. Without that, the song's own sound is played faster or slower, pitch and all.
 */
let pace = 1;
let stretched: AudioBuffer | null = null;
/** Kept: the same song slower, for A and B. They're big. */
const STRETCHED = isTouchBrowser ? 1 : 2;
const made = new Map<string, Promise<AudioBuffer>>();
/** One at a time. A speed that isn't wanted any more when its turn comes is left out. */
let working: Promise<unknown> = Promise.resolve();

/** Bumped by every load and stop: a slow decode that finishes after a newer one must not take over. */
let loads = 0;

/**
 * For the play, pause, next and previous keys on the keyboard (F7, F8, F9 on a Mac). The computer only hands them to
 * what plays an audio element, and Web Audio isn't one: so a silent element plays along with the music. (Not on
 * phones and tablets.)
 */
let keys: HTMLAudioElement | null = null;
let keysCheck: ReturnType<typeof setTimeout> | null = null;
/** Pocket wants the silence on. After sleep, the Mac's web view starts it again by itself. */
let keysHeld = false;
/** What the computer was last told about where the song is. */
let told: { at: number; wall: number } | null = null;

/**
 * The Mac's web view presses pause when the computer goes to sleep, and play again when it wakes up. Music shouldn't
 * start by itself then. So: when a pause stopped the music (as `sleptClock`), and if the computer slept since, that play is ignored.
 */
let stopped: number | null = null;
/** Only moves while a Mac sleeps: its wall clock goes on, and `performance` stands still. Other browsers don't press keys. */
const sleptClock = () => (globalThis.navigator?.vendor?.startsWith('Apple') ? Date.now() - performance.now() : 0);

const ended: (() => void)[] = [];
const remote: ((e: RemoteCommand) => void)[] = [];

function context(): AudioContext {
  if (!ctx) {
    const Ctx = globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = rate ? new Ctx({ latencyHint: 'interactive', sampleRate: rate }) : new Ctx({ latencyHint: 'interactive' });
    // A headset in a call can report 16 kHz: don't decode music down to that.
    rate ||= Math.max(44_100, ctx.sampleRate);
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    used();
  }
  return ctx;
}

/** Counts as use now; lets go of the speakers if nothing plays for a while. */
function used() {
  lastUsed = Date.now();
  if (resting) clearTimeout(resting);
  resting = setTimeout(() => {
    resting = null;
    if (playing || loading) used();
    else drop();
  }, REST_MS);
}

/** Close `ctx`. The next sound opens a new one. */
function drop() {
  const old = ctx;
  if (voice) voice.source.onended = null;
  voice = null;
  ctx = null;
  master = null;
  pulse = null;
  if (resting) clearTimeout(resting);
  resting = null;
  if (old && old.state !== 'closed') old.close().catch(() => {});
}

/** Something played, and the sound stopped or the computer slept since: go on from there with a new `ctx`. */
function revive() {
  if (!playing || !ctx) return;
  const now = { wall: Date.now(), audio: ctx.currentTime };
  if (!pulse) {
    pulse = { ...now, revived: false };
    return;
  }
  const behind = now.wall - pulse.wall - (now.audio - pulse.audio) * 1000;
  const moved = now.audio > pulse.audio;
  if (behind > STALL_MS && !pulse.revived) {
    const at = position();
    drop();
    context();
    engine.unlock();
    start(at);
    // Once is enough: if this one doesn't run either, it's waiting for a click.
    pulse = { wall: Date.now(), audio: 0, revived: true };
  } else if (moved) {
    pulse = { ...now, revived: false };
  }
}

/** Eight bits of nothing. Browsers ignore elements of a few seconds. */
function silentFile(seconds = 20, perSecond = 8000): string {
  const n = seconds * perSecond;
  const bytes = new Uint8Array(44 + n).fill(128);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + n, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, perSecond, true);
  view.setUint32(28, perSecond, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, n, true);
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}

function holdKeys() {
  if (typeof Audio === 'undefined' || isTouchBrowser) return;
  if (!keys) {
    keys = new Audio(silentFile());
    keys.loop = true;
    keys.addEventListener('play', () => !keysHeld && restKeys());
  }
  keysHeld = true;
  if (keys.paused) void keys.play().catch(() => {}); // Before the first click a browser says no.
  if (keysCheck) clearTimeout(keysCheck);
  // Nothing came of it (cancelled, couldn't be loaded), or the music ended.
  keysCheck = setTimeout(() => {
    keysCheck = null;
    if (playing || loading) holdKeys();
    else restKeys();
  }, 2000);
}

/**
 * Paused: the keys stay with Pocket until something else plays. The Mac's web view must hear it from here, before the
 * element stops, and as a change from playing to paused: otherwise it takes the music for still playing, and presses play
 * when the computer wakes up.
 */
function restKeys() {
  if (keysCheck) clearTimeout(keysCheck);
  keysCheck = null;
  keysHeld = false;
  const ms = keys && (globalThis.navigator as Navigator | undefined)?.mediaSession;
  if (ms) ms.playbackState = 'playing';
  tell();
  keys?.pause();
}

/** For the song's time in the computer's own controls: the element's is that of the silence. */
function tell() {
  const ms = keys && (globalThis.navigator as Navigator | undefined)?.mediaSession;
  if (!ms) return;
  const at = position();
  told = { at, wall: Date.now() };
  try {
    ms.playbackState = playing ? 'playing' : ms.metadata ? 'paused' : 'none';
    ms.setPositionState?.(current ? { duration: current.buffer.duration, position: Math.min(at, current.buffer.duration), playbackRate: pace } : undefined);
  } catch {}
}

function evict(keep: string) {
  let total = 0;
  const byRecent = [...buffers.entries()].sort((a, b) => b[1].used - a[1].used);
  for (const [id, e] of byRecent) {
    if (!e.buffer) continue;
    total += e.buffer.length * e.buffer.numberOfChannels * 4;
    if (total > CACHE_BYTES && id !== keep && id !== current?.id) buffers.delete(id);
  }
}

function decode(src: EngineSource): Promise<AudioBuffer> {
  const hit = buffers.get(src.id);
  if (hit) {
    hit.used = Date.now();
    return hit.promise;
  }
  const entry = { used: Date.now() } as Entry;
  entry.promise = (async () => {
    const res = await fetch(src.url);
    if (!res.ok) throw new Error(`Couldn't load audio (${res.status})`);
    const bytes = await res.arrayBuffer();
    if (!rate) context();
    // Not with `ctx`: loading ahead mustn't open the speakers or keep them open.
    const buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes);
    entry.buffer = buffer;
    evict(src.id);
    return buffer;
  })();
  entry.promise.catch(() => buffers.delete(src.id));
  buffers.set(src.id, entry);
  return entry.promise;
}

/** The sound of a song, from memory if it's there. */
export const decoded = (src: EngineSource) => decode(src);

/** A song at another speed with the pitch it has. */
function stretchOf({ id, buffer }: { id: string; buffer: AudioBuffer }, speed: number): Promise<AudioBuffer> {
  const key = `${speed} ${id}`;
  const hit = made.get(key);
  // (The one used last is the last to go.)
  made.delete(key);
  const job = hit ?? bufferOf(buffer, (channels) => stretch(channels, buffer.sampleRate, speed, breather()));
  made.set(key, job);
  while (made.size > STRETCHED) made.delete(made.keys().next().value!);
  if (!hit) job.catch(() => made.delete(key));
  return job;
}

/** Goes on at the speed that was asked for, from the same spot. */
async function respeed() {
  const song = current;
  const want = asked;
  let sound: AudioBuffer | null = null;
  if (song && want.keepPitch && want.speed !== 1) {
    try {
      const job = working.then(() => (song === current && want === asked ? stretchOf(song, want.speed) : null));
      working = job.catch(() => {});
      sound = await job;
    } catch {} // Not enough memory: then the pitch goes along.
    if (song !== current || want !== asked) return;
  }
  const at = position();
  const live = playing && voice && !sound && !stretched;
  stretched = sound;
  pace = want.speed;
  offset = at;
  if (!playing || !ctx) return;
  if (!live) return start(at);
  // The same sound, only faster or slower: no restart.
  startedAt = ctx.currentTime;
  voice!.source.playbackRate.setValueAtTime(pace, startedAt);
  tell();
}

/** Where playback is now, folding the loop back in once the source has wrapped. */
function position(): number {
  if (!playing || !ctx) return offset;
  const p = offset + (ctx.currentTime - startedAt) * pace;
  if (loop && offset < loop.end && p >= loop.end) return loop.start + ((p - loop.end) % (loop.end - loop.start));
  return Math.min(p, current?.buffer.duration ?? p);
}

/** The part of a loop this file has, or null if it's (almost) none. */
function fitLoop(l: EngineLoop | null, duration: number): EngineLoop | null {
  if (!l) return null;
  const end = Math.min(l.end, duration);
  return end - l.start >= 0.05 ? { start: l.start, end } : null;
}

/** Past the loop end means the loop start. */
const entry = (s: number) => (loop && s >= loop.end ? loop.start : s);

function silence() {
  if (!voice || !ctx) return;
  const { source, gain } = voice;
  voice = null;
  source.onended = null;
  const t = ctx.currentTime;
  gain.gain.setValueAtTime(gain.gain.value, t);
  gain.gain.linearRampToValueAtTime(0, t + FADE);
  source.stop(t + FADE + 0.002);
}

function start(at: number) {
  if (!current) return;
  const c = context();
  silence();
  const source = c.createBufferSource();
  source.buffer = stretched ?? current.buffer;
  if (!stretched) source.playbackRate.value = pace;
  applyLoop(source);
  const gain = c.createGain();
  source.connect(gain).connect(master!);
  const t = c.currentTime;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(1, t + FADE);
  source.start(t, Math.min(at, Math.max(0, current.buffer.duration - 0.001)) / stretchedBy());
  source.onended = () => {
    if (voice?.source !== source) return;
    voice = null;
    playing = false;
    offset = current?.buffer.duration ?? 0;
    used();
    ended.forEach((cb) => cb());
  };
  voice = { source, gain };
  offset = at;
  startedAt = t;
  playing = true;
  pulse = null;
  tell();
}

/** A second of the song is this much shorter in what's being played. */
const stretchedBy = () => (stretched ? pace : 1);

function applyLoop(source: AudioBufferSourceNode) {
  source.loop = !!loop;
  if (loop) {
    source.loopStart = loop.start / stretchedBy();
    source.loopEnd = loop.end / stretchedBy();
  }
}

/** Without a cover: the icon with its background up to the edges. Left to itself iPhone takes the small rounded one, on white. */
const cover = (url?: string): MediaImage[] => (url ? [{ src: url }] : isDesktop ? [] : [{ src: `${location.origin}/apple-touch-icon.png`, sizes: '512x512', type: 'image/png' }]);

function setMediaSession(meta: { title: string; artist: string; album: string; artworkUrl?: string }, canNext: boolean, canPrevious: boolean) {
  const ms = (globalThis.navigator as Navigator | undefined)?.mediaSession;
  if (!ms || typeof MediaMetadata === 'undefined') return;
  ms.metadata = new MediaMetadata({ title: meta.title, artist: meta.artist, album: meta.album, artwork: cover(meta.artworkUrl) });
  const send = (command: RemoteCommand['command'], position?: number) => remote.forEach((cb) => cb({ command, position }));
  const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {}
  };
  set('play', () => {
    const woke = !playing && stopped !== null && sleptClock() - stopped > 1000;
    stopped = null;
    if (woke) restKeys();
    else send('play');
  });
  set('pause', () => {
    stopped = playing ? sleptClock() : null;
    send('pause');
  });
  set('nexttrack', canNext ? () => send('next') : null);
  set('previoustrack', canPrevious ? () => send('previous') : null);
  set('seekto', (d) => send('seek', d.seekTime));
}

export const engine: Engine = {
  unlock() {
    holdKeys();
    const state = ctx?.state as string | undefined;
    if (ctx && !playing && (Date.now() - lastUsed > REST_MS || state === 'closed' || state === 'interrupted')) drop();
    const c = context();
    used();
    if (c.state === 'suspended') void c.resume();
  },
  async prepare(src) {
    await decode(src);
  },
  async load(src, at, nextLoop) {
    const my = ++loads;
    loading++;
    const buffer = await decode(src).finally(() => {
      loading--;
      used();
    });
    if (my !== loads) throw new Error('Replaced by a newer load');
    silence();
    playing = false;
    current = { id: src.id, buffer };
    stretched = null;
    pace = asked.speed;
    if (pace !== 1 && asked.keepPitch) {
      // (Its speed can be changed again meanwhile. That starts this over by itself.)
      await respeed();
      if (my !== loads) throw new Error('Replaced by a newer load');
    }
    loop = fitLoop(nextLoop, buffer.duration);
    offset = entry(Math.max(0, Math.min(at, buffer.duration)));
    return buffer.duration;
  },
  play() {
    if (!current || playing) return;
    engine.unlock();
    start(offset >= current.buffer.duration && !loop ? 0 : offset);
  },
  pause() {
    if (playing) {
      offset = position();
      playing = false;
      silence();
      used();
    }
    restKeys();
  },
  seek(seconds) {
    if (!current) return;
    const at = entry(Math.max(0, Math.min(seconds, current.buffer.duration)));
    if (playing) return start(at);
    offset = at;
    tell();
  },
  setLoop(next) {
    const at = position();
    loop = current ? fitLoop(next, current.buffer.duration) : null;
    if (!playing || !voice) {
      offset = entry(at);
      return;
    }
    if (loop && at >= loop.end) return start(loop.start);
    // Re-anchor, then retarget the live source: no restart, so no gap.
    offset = at;
    startedAt = ctx!.currentTime;
    applyLoop(voice.source);
  },
  setSpeed(speed, keepPitch) {
    if (speed === asked.speed && keepPitch === asked.keepPitch) return;
    asked = { speed, keepPitch };
    if (current) void respeed();
  },
  setVolume(v) {
    volume = v;
    if (!master || !ctx) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    // Between two versions there's nothing to glide: the next one starts at its own level.
    if (playing) master.gain.setTargetAtTime(v, ctx.currentTime, 0.01);
    else master.gain.setValueAtTime(v, ctx.currentTime);
  },
  stop() {
    loads++;
    silence();
    playing = false;
    current = null;
    stretched = null;
    made.clear();
    offset = 0;
    loop = null;
    used();
    if (globalThis.navigator?.mediaSession) navigator.mediaSession.metadata = null;
    restKeys();
  },
  async status() {
    revive();
    // Jumped back in a loop.
    if (playing && told && Math.abs(position() - told.at - ((Date.now() - told.wall) / 1000) * pace) > 1.5) tell();
    return { position: position(), playing };
  },
  now: () => (current ? position() : null),
  pace: () => pace,
  silenced: () => playing && ctx?.state !== 'running',
  setNowPlaying: setMediaSession,
  localFile: () => null,
  onEnded: (cb) => void ended.push(cb),
  onRemote: (cb) => void remote.push(cb),
  onState: () => {},
};

// Coming to the front with a song on, Pocket takes the keys from whatever had them. (A web page doesn't.)
if (isDesktop && typeof window !== 'undefined')
  window.addEventListener('focus', () => {
    if (playing || loading || !(globalThis.navigator as Navigator | undefined)?.mediaSession?.metadata) return;
    holdKeys();
    setTimeout(() => !playing && !loading && restKeys(), 300);
  });

// Headphones in or out while nothing plays: the next song opens the speakers that are there then.
(globalThis.navigator as Navigator | undefined)?.mediaDevices?.addEventListener?.('devicechange', () => {
  if (!playing && !loading) drop();
});
