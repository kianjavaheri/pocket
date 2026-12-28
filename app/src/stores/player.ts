import type { Track, TrackVersion } from '@shared/types';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { mapLoop } from '@shared/bars';
import { create } from 'zustand';

import { api, type VersionPatch } from '@/lib/api';
import { backfillAnalysis } from '@/lib/backfill';
import { engine } from '@/lib/engine';
import { fillBars } from '@/lib/fileBars';
import type { EngineLoop, EngineSource } from '@/lib/engine.types';
import { markPlayed } from '@/lib/history';
import { patchFrom } from '@/lib/measure';
import { kv } from '@/lib/storage';
import { setInUse, useDownloads } from './downloads';
import { findTrack, trackById, useLibrary } from './library';
import { ui } from './ui';

export interface QueueItem {
  trackId: string;
  /** Specific version to play (e.g. comparing an older mix); defaults to the current version. */
  version: TrackVersion;
  /** Picked by hand (an older mix): stays on it. Otherwise the song's newest version plays when its turn comes. */
  pinned?: boolean;
}

export type RepeatMode = 'off' | 'one' | 'all';

interface PlayerState {
  queue: QueueItem[];
  index: number;
  /** The page the queue was started from (its path: a tag, a collection…), or null for a single song. */
  from: string | null;
  playing: boolean;
  /** Loading the track (first play downloads/decodes it; after that it's instant). */
  buffering: boolean;
  position: number; // seconds
  duration: number; // seconds
  volume: number; // 0..1
  muted: boolean;
  /** A/B loop on one track (seconds). Switching versions of that track keeps it on the same bars. */
  loop: Loop | null;
  /** Next picks a random song from the queue that hasn't played yet (a toggle, like Spotify's). */
  shuffle: boolean;
  /** Desktop: when true, an open track page switches its tab to follow the currently playing song. */
  followPlayback: boolean;
  /** True: stay in the current song's container when it ends (never advance to the next song). */
  stayOnTrack: boolean;
  /** Repeat mode: off, loop current song, or loop the whole queue/collection. */
  repeat: RepeatMode;
  /** Index Next will play, or null at the end of the queue. */
  upNext: number | null;
  /** Another device is playing: all of this is what it says, and the buttons work over there (connect.ts). */
  elsewhere: boolean;

  /** No `startIndex`: from the top, or a random song when shuffle is on. */
  playTracks(trackIds: string[], startIndex?: number, from?: string | null): Promise<void>;
  toggleShuffle(): void;
  toggleFollowPlayback(): void;
  toggleStayOnTrack(): void;
  setRepeat(mode: RepeatMode): void;
  cycleRepeat(): void;
  playVersion(trackId: string, version: TrackVersion, atSeconds?: number): Promise<void>;
  toggle(): void;
  next(): void;
  previous(): void;
  seek(seconds: number): void;
  stop(): void;
  setVolume(v: number): void;
  toggleMute(): void;
  /** `keepPlayhead` while dragging a handle, so the playhead doesn't jump on every move. */
  setLoop(loop: Loop | null, keepPlayhead?: boolean): void;
  /** Keep playback and the queue intact when `oldTrackId` is merged as a version of `merged`. */
  replaceTrack(oldTrackId: string, merged: Track): void;
  /** Put back what was on when Pocket was closed, paused. Nothing loads until play is pressed. */
  restore(queue: QueueItem[], index: number, position: number, duration: number, loop: Loop | null, from?: string | null): void;
  /** Whatever was on, go on with this: something moved here from another device. */
  take(what: Taken, play: boolean): Promise<void>;
  /** Take songs that no longer exist out of the queue (never the one playing). */
  dropMissing(): void;
}

export interface Loop {
  trackId: string;
  start: number;
  end: number;
}

export type Taken = Pick<PlayerState, 'queue' | 'index' | 'from' | 'position' | 'shuffle' | 'repeat' | 'stayOnTrack' | 'loop'>;

/** What another device can be asked to do. (`cycleRepeat` ends up in `setRepeat`.) */
export const SENDABLE = ['playTracks', 'playVersion', 'toggle', 'next', 'previous', 'seek', 'setLoop', 'setRepeat', 'toggleShuffle', 'toggleStayOnTrack'] as const;
export type Sendable = (typeof SENDABLE)[number];
let send: ((what: Sendable, args: unknown[]) => void) | null = null;

const VOLUME_KEY = 'pocket.volume';
const SHUFFLE_KEY = 'pocket.shuffle';
const FOLLOW_KEY = 'pocket.followPlayback';
const STAY_KEY = 'pocket.stayOnTrack';
const REPEAT_KEY = 'pocket.repeat';
const POLL_MS = 200;

/** Bumped by every load/stop; a load that finishes after a newer one gives up. */
let token = 0;
/** Something is loaded in the engine and ready for play/seek. */
let loaded = false;
/** Counts seeks, so a position read before one is ignored. */
let seeks = 0;
/** The queue played to the end: play starts it over. */
let ended = false;
let poll: ReturnType<typeof setInterval> | null = null;
let loopTimer: ReturnType<typeof setTimeout> | null = null;
const patched = new Set<string>();
/** Shuffle bookkeeping for the current queue: what has played, in order (Previous walks back through it). */
let played: number[] = [];

const randomOf = (xs: number[]) => xs[Math.floor(Math.random() * xs.length)];

/** Links to the audio say when they stop working. */
const linkExpired = (url: string) => {
  const exp = /[?&]exp=(\d+)/.exec(url)?.[1];
  return !!exp && Number(exp) < Date.now() + 60_000;
};

const sourceOf = (v: TrackVersion): EngineSource => ({ id: v.id, url: v.url, filename: v.filename });

function metadataFor(item: QueueItem | undefined) {
  const t = item ? trackById(item.trackId) : undefined;
  return {
    // Only what the owner typed in (Song info): no account name or app name filling the gaps.
    title: t?.title ?? '',
    artist: t?.artist ?? '',
    album: t?.album ?? '',
    artworkUrl: t?.coverUrl ?? undefined,
  };
}

/** Load ahead (next in queue, the A/B partner) so pressing it is instant. Best-effort. */
export function prefetchVersion(version: TrackVersion | null | undefined) {
  if (version?.url) engine.prepare(sourceOf(version)).catch(() => {});
}

/** From here on another device plays: quiet here, and the buttons go to `to`. Null: they work here again. */
export function playElsewhere(to: typeof send) {
  if (to) {
    token++;
    loaded = false;
    ended = false;
    if (poll) clearInterval(poll);
    poll = null;
    engine.stop();
    setInUse(null);
  }
  send = to;
  usePlayer.setState(to ? { elsewhere: true, buffering: false } : { elsewhere: false, playing: false, buffering: false });
}

export const usePlayer = create<PlayerState>((set, get) => {
  const current = () => get().queue[get().index];
  /** What Next plays from here: the following song, or a random unplayed one when shuffling (wrapping when repeat === 'all'). */
  const pickNext = (allowWrap = true): number | null => {
    const { queue, index, shuffle, repeat } = get();
    if (!queue.length) return null;
    if (!shuffle) {
      if (index < queue.length - 1) return index + 1;
      return allowWrap && repeat === 'all' ? 0 : null;
    }
    const seen = new Set(played);
    const left = queue.map((_, i) => i).filter((i) => i !== index && !seen.has(i));
    if (left.length) return randomOf(left)!;
    if (allowWrap && repeat === 'all') {
      const pool = queue.length > 1 ? queue.map((_, i) => i).filter((i) => i !== index) : [0];
      return randomOf(pool)!;
    }
    return null;
  };
  const armNext = () => {
    const upNext = pickNext();
    set({ upNext });
    const { queue, index } = get();
    if (loaded) engine.setNowPlaying(metadataFor(queue[index]), upNext != null, queue.length > 1);
    if (upNext != null && upNext !== index) prefetchVersion(queue[upNext]?.version);
  };
  const replayCurrent = () => {
    ended = false;
    engine.seek(0);
    engine.play();
    set({ playing: true, position: 0 });
    startPolling();
  };
  const loopFor = (item: QueueItem | undefined): EngineLoop | null => {
    const l = get().loop;
    return l && item && l.trackId === item.trackId ? { start: l.start, end: l.end } : null;
  };

  const tick = () => {
    const my = token;
    const at = seeks;
    void engine.status().then((s) => {
      // A reading taken before a seek would flick the playhead back for a moment.
      if (my !== token || !loaded || at !== seeks) return;
      set({ position: s.position, playing: s.playing });
      if (!s.playing) stopPolling();
    });
  };
  const startPolling = () => {
    if (!poll) poll = setInterval(tick, POLL_MS);
  };
  const stopPolling = () => {
    if (poll) clearInterval(poll);
    poll = null;
  };

  const load = async (queue: QueueItem[], index: number, atSeconds = 0, fresh = false) => {
    if (!queue[index]) return;
    if (fresh) played = [];
    if (played[played.length - 1] !== index) played.push(index);
    engine.unlock();
    const my = ++token;
    loaded = false;
    ended = false;
    engine.pause();
    stopPolling();
    // A loop belongs to one track; starting something else drops it.
    if (get().loop && !queue.some((q) => q.trackId === get().loop?.trackId)) set({ loop: null });
    set({ queue, index, position: atSeconds, duration: (queue[index].version.durationMs ?? 0) / 1000, playing: false, buffering: true });
    // Next works from here right away, even if this one is slow to load or fails.
    set({ upNext: pickNext() });
    const seeksBefore = seeks;

    try {
      // Make sure the stream URL hasn't expired. Not needed for a file that's already on this device.
      const { version } = queue[index];
      if (/^https?:/.test(version.url) && !engine.localFile(version.id)) await useLibrary.getState().ensureFresh();
      if (my !== token) return;
      // Re-resolve versions after a possible refresh (signed URLs rotate).
      const fresh = queue.map((q) => {
        const t = trackById(q.trackId);
        if (!t?.currentVersion || (q.pinned && t.currentVersion.id !== q.version.id)) return q;
        return { ...q, version: t.currentVersion };
      });
      let item = fresh[index]!;
      // A mix picked by hand isn't in the library, so its link isn't renewed with it.
      if (item.pinned && linkExpired(item.version.url) && !engine.localFile(item.version.id)) {
        const renewed = (await api.versions(item.trackId).catch(() => [])).find((v) => v.id === item.version.id);
        if (my !== token) return;
        if (renewed) fresh[index] = item = { ...item, version: renewed };
      }
      set({ queue: fresh });
      setInUse(item.version.id);
      const loopAsked = loopFor(item);
      const duration = await engine.load(sourceOf(item.version), atSeconds, loopAsked);
      if (my !== token) return;
      loaded = true;
      // This version ends before the loop starts: there's nothing to loop.
      const l = get().loop;
      if (l && l.trackId === item.trackId && l.start >= duration - 0.25) set({ loop: null });
      // Catch up with a loop or a seek made while it was loading.
      const loopNow = loopFor(item);
      if (loopNow?.start !== loopAsked?.start || loopNow?.end !== loopAsked?.end) engine.setLoop(loopNow);
      if (seeks !== seeksBefore) engine.seek(get().position);
      engine.play();
      set({ duration, playing: true, buffering: false });
      startPolling();
      armNext();
      onItemStarted(item, duration);
    } catch (e) {
      if (my !== token) return;
      // Offline with the newest mix not downloaded yet: play the one before it, if it's on this device.
      const item = get().queue[index]!;
      const older = useDownloads.getState().olderCopy(item.trackId);
      if (older && !item.pinned && older.id !== item.version.id) {
        ui.toast(`v${item.version.versionNumber} isn't on this device yet. Playing v${older.versionNumber}.`);
        return void load(
          get().queue.map((q, i) => (i === index ? { ...q, version: older, pinned: true } : q)),
          index,
          atSeconds,
        );
      }
      set({ buffering: false, playing: false });
      ui.toast((e as Error).message || "Couldn't play this track.");
    }
  };

  const goTo = (i: number) => {
    const { queue } = get();
    if (queue[i]) void load(queue, i);
  };

  engine.onEnded(() => {
    const { queue, index, shuffle, stayOnTrack, repeat } = get();
    if (!queue.length) return;
    // Stay-on-track mode: never leave this song's container (and never cycle versions).
    // Both repeat 'one' and 'all' loop this track; 'off' stops at the end.
    if (stayOnTrack) {
      if (repeat !== 'off') return replayCurrent();
      ended = true;
      stopPolling();
      set({ playing: false, position: 0 });
      return;
    }
    if (repeat === 'one') return replayCurrent();
    // Play through collection/library.
    const nextUnseen = pickNext(false);
    // The one already lined up (and preloaded), not a fresh random pick.
    if (nextUnseen != null) return goTo(get().upNext ?? nextUnseen);
    if (repeat === 'all') {
      if (queue.length === 1) return replayCurrent();
      if (shuffle) {
        played = [];
        const pool = queue.map((_, i) => i).filter((i) => i !== index);
        return goTo(randomOf(pool)!);
      }
      return goTo(0);
    }
    ended = true;
    stopPolling();
    set({ playing: false, position: 0 });
  });
  engine.onState((playing) => {
    set({ playing });
    if (playing) startPolling();
    else tick();
  });
  engine.onRemote(({ command, position }) => {
    const p = get();
    // Still loading: it will play by itself. Toggling here would cancel it.
    if (p.buffering && (command === 'play' || command === 'toggle')) return;
    if (command === 'play' && !p.playing) p.toggle();
    else if (command === 'pause' && p.playing) p.toggle();
    else if (command === 'toggle') p.toggle();
    else if (command === 'next') p.next();
    else if (command === 'previous') p.previous();
    else if (command === 'seek' && position != null) p.seek(position);
  });

  const player: PlayerState = {
    queue: [],
    index: 0,
    from: null,
    playing: false,
    buffering: false,
    position: 0,
    duration: 0,
    volume: 1,
    muted: false,
    loop: null,
    shuffle: false,
    followPlayback: false,
    stayOnTrack: false,
    repeat: 'off' as RepeatMode,
    upNext: null,
    elsewhere: false,

    async playTracks(trackIds, startIndex, from = null) {
      const items: QueueItem[] = [];
      let start = 0;
      trackIds.forEach((id, i) => {
        const t = trackById(id);
        if (!t?.currentVersion) return;
        if (i === startIndex) start = items.length;
        items.push({ trackId: id, version: t.currentVersion });
      });
      if (startIndex == null && get().shuffle && items.length) start = Math.floor(Math.random() * items.length);
      if (items.length) set({ from });
      await load(items, start, 0, true);
    },

    async playVersion(trackId, version, atSeconds) {
      const pinned = trackById(trackId)?.currentVersion?.id !== version.id;
      const { queue, index } = get();
      // Comparing versions of the song that's on: swap it in place, the rest of the queue stays.
      if (queue[index]?.trackId === trackId) {
        const loop = get().loop;
        if (loop?.trackId === trackId) set({ loop: mapLoop(loop, queue[index].version, version) });
        await load(
          queue.map((q, i) => (i === index ? { trackId, version, pinned } : q)),
          index,
          atSeconds,
        );
        return;
      }
      set({ from: null });
      await load([{ trackId, version, pinned }], 0, atSeconds, true);
    },

    restore(queue, index, position, duration, loop, from = null) {
      const item = queue[index];
      if (!item || get().queue.length) return;
      const length = item.version.durationMs ? item.version.durationMs / 1000 : duration;
      played = [index];
      // A newer mix may have come in meanwhile, and be shorter.
      set({ queue, index, from, position: length && position >= length ? 0 : position, duration: length, loop: loop?.trackId === item.trackId ? loop : null });
      set({ upNext: pickNext() });
    },

    async take({ queue, index, position, ...how }, play) {
      if (!queue[index]) return;
      set(how);
      if (play) return load(queue, index, position, true);
      token++;
      loaded = false;
      ended = false;
      stopPolling();
      engine.stop();
      played = [index];
      set({ queue, index, position, duration: (queue[index].version.durationMs ?? 0) / 1000, playing: false, buffering: false });
      set({ upNext: pickNext() });
    },

    toggleShuffle() {
      const shuffle = !get().shuffle;
      set({ shuffle });
      // Starting fresh from here: everything else in the queue is up for grabs.
      played = get().queue.length ? [get().index] : [];
      armNext();
      void kv.set(SHUFFLE_KEY, shuffle);
    },

    toggleFollowPlayback() {
      const followPlayback = !get().followPlayback;
      set({ followPlayback });
      void kv.set(FOLLOW_KEY, followPlayback);
    },

    toggleStayOnTrack() {
      const stayOnTrack = !get().stayOnTrack;
      set({ stayOnTrack });
      armNext();
      void kv.set(STAY_KEY, stayOnTrack);
    },

    cycleRepeat() {
      const cur = get().repeat;
      get().setRepeat(cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off');
    },

    setRepeat(repeat) {
      set({ repeat });
      armNext();
      void kv.set(REPEAT_KEY, repeat);
    },

    toggle() {
      if (!get().queue.length) return;
      if (get().buffering) {
        // Tapped again while loading: cancel.
        token++;
        set({ buffering: false });
        return;
      }
      if (!loaded) return void load(get().queue, get().index, get().position);
      engine.unlock();
      if (get().playing) {
        engine.pause();
        stopPolling();
        set({ playing: false });
        tick();
        return;
      }
      if (ended) {
        ended = false;
        played = [];
        const first = get().stayOnTrack ? get().index : get().shuffle ? Math.floor(Math.random() * get().queue.length) : 0;
        if (get().index !== first) return goTo(first);
        engine.seek(0);
      }
      engine.play();
      set({ playing: true });
      startPolling();
    },
    next() {
      const upNext = get().upNext ?? pickNext();
      if (upNext != null) goTo(upNext);
    },
    previous() {
      // Like most players: restart the track unless we're near the start.
      if (get().position <= 3 && get().shuffle && played.length > 1) {
        played.pop();
        return goTo(played[played.length - 1]!);
      }
      if (get().position > 3 || get().index === 0) get().seek(0);
      else goTo(get().index - 1);
    },
    seek(seconds) {
      const s = Math.max(0, Math.min(seconds, get().duration || seconds));
      const l = loopFor(current());
      ended = false;
      seeks++;
      set({ position: l && s >= l.end ? l.start : s });
      if (loaded) engine.seek(s);
    },
    stop() {
      token++;
      loaded = false;
      ended = false;
      stopPolling();
      engine.stop();
      played = [];
      setInUse(null);
      set({ queue: [], index: 0, from: null, upNext: null, playing: false, buffering: false, position: 0, duration: 0 });
    },
    setVolume(v) {
      const volume = Math.min(1, Math.max(0, v));
      const muted = volume === 0 ? get().muted : false;
      set({ volume, muted });
      engine.setVolume(muted ? 0 : volume);
      void kv.set(VOLUME_KEY, { volume, muted });
    },
    setLoop(loop, keepPlayhead) {
      const valid = loop && loop.end - loop.start >= 0.25 ? loop : null;
      set({ loop: valid });
      if (loopTimer) clearTimeout(loopTimer);
      loopTimer = null;
      if (!loaded) return;
      const mine = loopFor(current());
      if (keepPlayhead) {
        // Dragging a handle. On iPhone a loop change re-arms the player (a brief restart), so it waits
        // for the finger to lift; the browser retargets the live loop for free, so it follows along.
        if (Platform.OS !== 'web') return;
        loopTimer = setTimeout(() => {
          loopTimer = null;
          engine.setLoop(loopFor(current()));
        }, 90);
        return;
      }
      // Both engines already jump to the loop start when the playhead is past the new end.
      engine.setLoop(mine);
      if (mine) {
        const p = get().position;
        if (p >= mine.end) set({ position: mine.start });
        else if (p < mine.start) get().seek(mine.start);
      }
    },
    toggleMute() {
      const muted = !get().muted;
      set({ muted });
      engine.setVolume(muted ? 0 : get().volume);
      void kv.set(VOLUME_KEY, { volume: get().volume, muted });
    },
    dropMissing() {
      const { queue, index } = get();
      const kept = queue.map((_, i) => i).filter((i) => i === index || trackById(queue[i]!.trackId));
      if (kept.length === queue.length) return;
      const to = new Map(kept.map((old, i) => [old, i]));
      played = played.map((i) => to.get(i)).filter((i): i is number => i !== undefined);
      set({ queue: kept.map((i) => queue[i]!), index: to.get(index)! });
      armNext();
    },
    replaceTrack(oldTrackId, merged) {
      const { queue, index, loop } = get();
      const hasTrack = queue.some((q) => q.trackId === oldTrackId);
      const nextLoop = loop?.trackId === oldTrackId ? { ...loop, trackId: merged.id } : loop;
      if (!hasTrack) {
        if (nextLoop !== loop) set({ loop: nextLoop });
        return;
      }
      const playingId = queue[index]?.trackId;
      const keepActive = playingId === oldTrackId || playingId === merged.id;
      const nextQueue: QueueItem[] = [];
      const indexMap = new Map<number, number>();
      let seenMerged = false;
      queue.forEach((q, i) => {
        const isOld = q.trackId === oldTrackId;
        const isMerged = isOld || q.trackId === merged.id;
        if (isMerged) {
          // If both tracks were in the queue, keep whichever one is currently playing (else the first).
          if (keepActive && i !== index) return;
          if (!keepActive && seenMerged) return;
          seenMerged = true;
        }
        const version = isOld && merged.currentVersion?.id === q.version.id ? merged.currentVersion : q.version;
        indexMap.set(i, nextQueue.length);
        nextQueue.push(isOld ? { trackId: merged.id, version, pinned: merged.currentVersion?.id !== version.id } : q);
      });
      const nextIndex = indexMap.get(index) ?? 0;
      played = played.map((i) => indexMap.get(i)).filter((i): i is number => i !== undefined);
      set({ queue: nextQueue, index: nextIndex, loop: nextLoop });
      armNext();

      // Sync the renumbered version metadata (e.g. "Version 2 of 2") without interrupting audio.
      const currentVerId = nextQueue[nextIndex]?.version.id;
      void api
        .versions(merged.id)
        .then((versions) => {
          const cur = get().queue;
          const byId = new Map(versions.map((v) => [v.id, v]));
          let changed = false;
          const updated = cur.map((q) => {
            if (q.trackId !== merged.id) return q;
            const match = byId.get(q.version.id) ?? (q.version.id === currentVerId ? merged.currentVersion : null);
            if (!match) return q;
            changed = true;
            return { ...q, version: { ...match, url: q.version.url } };
          });
          if (changed) {
            set({ queue: updated });
            armNext();
          }
        })
        .catch(() => {});
    },
  };
  for (const what of SENDABLE) {
    const here = player[what] as (...args: unknown[]) => unknown;
    Object.assign(player, { [what]: (...args: unknown[]) => (send ? Promise.resolve(send(what, args)) : here(...args)) });
  }
  return player;
});

function onItemStarted(item: QueueItem, duration: number) {
  markPlayed(item.trackId);
  // Fill in duration for uploads that couldn't be analyzed (e.g. imported on iPhone).
  if (duration > 0 && item.version.durationMs == null && !patched.has(item.version.id)) {
    patched.add(item.version.id);
    void persistVersionPatch(item.trackId, item.version.id, { durationMs: Math.round(duration * 1000) });
  }
  // Tempo and sections written in the file (songs from before Pocket read them).
  void fillBars(item.trackId, item.version).then((v) => v && keepVersion(item.trackId, v));
  if ((item.version.peaks && item.version.analyzed) || patched.has(`measure:${item.version.id}`)) return;
  // The phone now has the file locally (downloaded or cached for playback); web analyzes the stream.
  const local = engine.localFile(item.version.id) ?? useDownloads.getState().localUri(item.version.id);
  patched.add(`measure:${item.version.id}`);
  void backfillAnalysis(local ?? item.version.url, item.version.filename).then((a) => {
    const patch = a && patchFrom(item.version, a);
    if (patch && Object.keys(patch).length) void persistVersionPatch(item.trackId, item.version.id, patch);
  });
}

/** Show a version's new details everywhere it's in use. */
export function keepVersion(trackId: string, v: TrackVersion) {
  const t = trackById(trackId);
  if (t?.currentVersion?.id === v.id) useLibrary.getState().upsertTrack({ ...t, currentVersion: v });
  const q = usePlayer.getState().queue;
  usePlayer.setState({ queue: q.map((i) => (i.version.id === v.id ? { ...i, version: { ...i.version, ...v, url: i.version.url } } : i)) });
}

export async function persistVersionPatch(trackId: string, versionId: string, patch: VersionPatch) {
  try {
    const v = await api.patchVersion(trackId, versionId, patch);
    keepVersion(trackId, v);
    return v;
  } catch {
    // Best-effort; another client will fill it in.
    return null;
  }
}

export const useCurrentTrack = (): Track | undefined => {
  const item = usePlayer((s) => s.queue[s.index]);
  const track = useLibrary((s) => findTrack(s, item?.trackId));
  return track;
};

/**
 * Calls `onAdvance(nextId)` when playback moves on from track `id` (Next/Previous, lock screen,
 * or the song ending), so a screen showing the playing track can follow it.
 */
export function useFollowPlayback(id: string | null | undefined, onAdvance: (nextId: string) => void) {
  const advance = useRef(onAdvance);
  useEffect(() => {
    advance.current = onAdvance;
  });
  useEffect(() => {
    if (!id) return;
    return usePlayer.subscribe((s, prev) => {
      const now = s.queue[s.index]?.trackId;
      if (now && now !== id && prev.queue[prev.index]?.trackId === id) advance.current(now);
    });
  }, [id]);
}

export const useCurrentItem = () => usePlayer((s) => s.queue[s.index]);

void kv.get<boolean>(SHUFFLE_KEY).then((on) => {
  if (on) usePlayer.setState({ shuffle: true });
});
void kv.get<boolean>(FOLLOW_KEY).then((on) => {
  if (on) usePlayer.setState({ followPlayback: true });
});
void kv.get<boolean>(STAY_KEY).then((on) => {
  if (on) usePlayer.setState({ stayOnTrack: true });
});
void kv.get<RepeatMode>(REPEAT_KEY).then((mode) => {
  if (mode === 'off' || mode === 'one' || mode === 'all') usePlayer.setState({ repeat: mode });
});

// Restore the volume slider position.
void kv.get<{ volume: number; muted: boolean }>(VOLUME_KEY).then((v) => {
  if (!v) return;
  usePlayer.setState({ volume: v.volume, muted: v.muted });
  engine.setVolume(v.muted ? 0 : v.volume);
});

// Song info edited while it plays (title, artist, cover…): the lock screen and car display follow.
useLibrary.subscribe((s, prev) => {
  const p = usePlayer.getState();
  const item = p.queue[p.index];
  // (The device that plays looks after its own queue.)
  if (!item || p.elsewhere) return;
  // Deleted here or on another device: stop it if it's on, and drop it from what's coming up.
  if (s.tracks !== prev.tracks || s.stems !== prev.stems) {
    const gone = (id: string) => !findTrack(s, id) && !!findTrack(prev, id);
    if (gone(item.trackId)) return p.stop();
    if (p.queue.some((q) => gone(q.trackId))) p.dropMissing();
  }
  if (!loaded) return;
  const now = findTrack(s, item.trackId);
  const before = findTrack(prev, item.trackId);
  if (!now || (now.title === before?.title && now.artist === before?.artist && now.album === before?.album && now.coverUrl === before?.coverUrl)) return;
  engine.setNowPlaying(metadataFor(item), p.upNext != null, p.queue.length > 1);
});
