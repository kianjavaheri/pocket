import { type Track, type TrackVersion, versionTag } from '@shared/types';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { mapLoop, type Timed } from '@shared/bars';
import { gainOf } from '@shared/loudness';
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
import { add, again, begin, coming, complete, jump, type Line, move, type QueueItem, type RepeatMode, reshuffled, shuffled, stepBack, unshuffled, without } from './queue';
import { ui } from './ui';

export type { QueueItem, RepeatMode } from './queue';

interface PlayerState {
  /** In playing order, also when shuffled (queue.ts). */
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
  /** This song's versions are played equally loud, each turned down by some dB. Ends with the song: never on by itself. */
  matched: { trackId: string; gains: Record<string, number> } | null;
  /** This song plays faster or slower, its versions and stems too. Ends with the song, like `matched`. Null: as it is. */
  sped: Sped | null;
  /** What a change of speed does to the pitch: kept as it is, or along with it like on a tape. */
  keepPitch: boolean;
  /** The list plays in a random order (a toggle, like Spotify's). */
  shuffle: boolean;
  /** Desktop: when true, an open track page switches its tab to follow the currently playing song. */
  followPlayback: boolean;
  /** True: stay in the current song's container when it ends (never advance to the next song). */
  stayOnTrack: boolean;
  /** Repeat mode: off, loop current song, or loop the whole queue/collection. */
  repeat: RepeatMode;
  /** Index Next will play, or null at the end of the queue. */
  upNext: number | null;
  /** Index of the song Previous goes back to, or null at the beginning. */
  before: number | null;
  /** Another device is playing: all of this is what it says, and the buttons work over there (connect.ts). */
  elsewhere: boolean;

  /**
   * No `startIndex`: from the top, or a random song when shuffle is on. `versions`: which one of a song to play, by the
   * song's id, when it isn't the current one.
   */
  playTracks(trackIds: string[], startIndex?: number, from?: string | null, versions?: Record<string, TrackVersion>): Promise<void>;
  toggleShuffle(): void;
  /** Another random order for what's still to come. */
  reshuffle(): void;
  /** Behind the song that's on, ahead of the rest of the list. */
  addToQueue(trackIds: string[]): void;
  /** On to a song further down. `i`: its place in `queue`. (These name the songs too: the queue may just have moved on.) */
  playQueued(i: number, trackId: string): void;
  /** Drag one to another spot. Places among what's `coming` (queue.ts). */
  moveQueued(from: number, to: number, trackId: string): void;
  /** Places in `queue`. */
  removeQueued(gone: number[], trackIds: string[]): void;
  toggleFollowPlayback(): void;
  toggleStayOnTrack(): void;
  setRepeat(mode: RepeatMode): void;
  cycleRepeat(): void;
  /** Also for a stem: a song, its mixes and its stems take each other's place, and the queue around them stays. */
  playVersion(trackId: string, version: TrackVersion, atSeconds?: number, /** The tempo of what was on and of this one, for the loop. */ tempo?: [Timed | undefined, Timed | undefined]): Promise<void>;
  toggle(): void;
  next(): void;
  /** `song`: always the song before. Otherwise it starts this one over first, unless it only just began. */
  previous(song?: boolean): void;
  seek(seconds: number): void;
  stop(): void;
  setVolume(v: number): void;
  toggleMute(): void;
  matchLoudness(matched: PlayerState['matched']): void;
  /** For the song that's on. 1: as it is. */
  setSpeed(speed: number, keepPitch: boolean): void;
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

export interface Sped {
  trackId: string;
  speed: number;
  keepPitch: boolean;
}

export type Taken = Pick<PlayerState, 'queue' | 'index' | 'from' | 'position' | 'shuffle' | 'repeat' | 'stayOnTrack' | 'loop' | 'sped'>;

/** What another device can be asked to do. (`cycleRepeat` ends up in `setRepeat`.) */
export const SENDABLE = ['playTracks', 'playVersion', 'toggle', 'next', 'previous', 'seek', 'setLoop', 'setSpeed', 'setRepeat', 'toggleShuffle', 'toggleStayOnTrack', 'reshuffle', 'addToQueue', 'playQueued', 'moveQueued', 'removeQueued'] as const;
export type Sendable = (typeof SENDABLE)[number];
let send: ((what: Sendable, args: unknown[]) => void) | null = null;

const VOLUME_KEY = 'pocket.volume';
const SHUFFLE_KEY = 'pocket.shuffle';
const FOLLOW_KEY = 'pocket.followPlayback';
const STAY_KEY = 'pocket.stayOnTrack';
const REPEAT_KEY = 'pocket.repeat';
const PITCH_KEY = 'pocket.keepPitch';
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
/** Links to the audio say when they stop working. */
const linkExpired = (url: string) => {
  const exp = /[?&]exp=(\d+)/.exec(url)?.[1];
  return !!exp && Number(exp) < Date.now() + 60_000;
};

/** A stem goes with its song. */
const songOf = (id: string) => trackById(id)?.parentId ?? id;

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

/** The owner's volume, and what matching takes off the version that's on. */
function applyVolume() {
  const { volume, muted, matched, queue, index } = usePlayer.getState();
  engine.setVolume(muted ? 0 : volume * gainOf(matched?.gains[queue[index]?.version.id ?? ''] ?? 0));
}

/** To the engine: how fast the song that's on plays. */
function applySpeed() {
  const { sped } = usePlayer.getState();
  engine.setSpeed(sped?.speed ?? 1, !!sped?.keepPitch);
}

/** Load ahead (next in queue, the A/B partner) so pressing it is instant. Best-effort. */
export function prefetchVersion(version: TrackVersion | null | undefined) {
  if (version?.url) engine.prepare(sourceOf(version)).catch(() => {});
}

/** Where the song is this instant. (`position` is up to a fifth of a second old, which is almost half a beat.) */
export async function positionNow(): Promise<number> {
  const { position, elsewhere } = usePlayer.getState();
  if (!loaded || elsewhere) return position;
  return engine.status().then((s) => s.position, () => position);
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
  /** What Next plays from here. Repeating the list, a song on its own follows itself. */
  const pickNext = (): number | null => {
    const { queue, index, repeat } = get();
    return coming({ queue, index }, repeat)[0] ?? (repeat === 'all' && queue.length ? index : null);
  };
  const lineUp = () => set({ upNext: pickNext(), before: get().index > 0 ? get().index - 1 : null });
  const armNext = () => {
    lineUp();
    const { queue, index, upNext } = get();
    if (loaded) engine.setNowPlaying(metadataFor(queue[index]), upNext != null, queue.length > 1);
    if (upNext != null && upNext !== index) prefetchVersion(queue[upNext]?.version);
  };
  /** The same song goes on, with something else around it. */
  const rearrange = ({ queue, index }: Line) => {
    set({ queue, index });
    if (loaded) armNext();
    else lineUp();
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

  const load = async (queue: QueueItem[], index: number, atSeconds = 0) => {
    if (!queue[index]) return;
    engine.unlock();
    const my = ++token;
    loaded = false;
    ended = false;
    engine.pause();
    stopPolling();
    // A loop belongs to one track; starting something else drops it.
    if (get().loop && !queue.some((q) => q.trackId === get().loop?.trackId)) set({ loop: null });
    if (get().sped && songOf(queue[index].trackId) !== get().sped!.trackId) set({ sped: null });
    set({ queue, index, position: atSeconds, duration: (queue[index].version.durationMs ?? 0) / 1000, playing: false, buffering: true });
    // Next works from here right away, even if this one is slow to load or fails.
    lineUp();
    const seeksBefore = seeks;

    try {
      // Make sure the stream URL hasn't expired. Not needed for a file that's already on this device.
      const { version } = queue[index];
      if (/^https?:/.test(version.url) && !engine.localFile(version.id)) await useLibrary.getState().ensureFresh();
      if (my !== token) return;
      // Re-resolve versions after a possible refresh (signed URLs rotate).
      // (What's around this one may have changed meanwhile; it's still the one that's on.)
      const fresh = get().queue.map((q) => {
        const t = trackById(q.trackId);
        if (!t?.currentVersion || (q.pinned && t.currentVersion.id !== q.version.id)) return q;
        return { ...q, version: t.currentVersion };
      });
      set({ queue: fresh });
      let item = fresh[get().index]!;
      // A mix picked by hand isn't in the library, so its link isn't renewed with it.
      if (item.pinned && linkExpired(item.version.url) && !engine.localFile(item.version.id)) {
        const renewed = (await api.versions(item.trackId).catch(() => [])).find((v) => v.id === item.version.id);
        if (my !== token) return;
        if (renewed) set({ queue: get().queue.map((q, i) => (i === get().index ? (item = { ...item, version: renewed }) : q)) });
      }
      setInUse(item.version.id);
      const loopAsked = loopFor(item);
      applySpeed();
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
      if (get().matched && songOf(item.trackId) !== get().matched!.trackId) set({ matched: null });
      applyVolume();
      engine.play();
      set({ duration, playing: true, buffering: false });
      startPolling();
      armNext();
      onItemStarted(item, duration);
    } catch (e) {
      if (my !== token) return;
      // Offline with the newest mix not downloaded yet: play the one before it, if it's on this device.
      const item = current()!;
      const older = useDownloads.getState().olderCopy(item.trackId);
      if (older && !item.pinned && older.id !== item.version.id) {
        ui.toast(`${versionTag(item.version)} isn't on this device yet. Playing ${versionTag(older)}.`);
        const now = get().index;
        return void load(
          get().queue.map((q, i) => (i === now ? { ...q, version: older, pinned: true } : q)),
          now,
          atSeconds,
        );
      }
      set({ buffering: false, playing: false });
      ui.toast((e as Error).message || "Couldn't play this track.");
    }
  };

  const goTo = ({ queue, index }: Line) => void load(queue, index);
  const skipTo = (i: number) => {
    const { queue, index } = get();
    if (i === index) void load(queue, i);
    else if (queue[i]) goTo(jump({ queue, index }, i));
  };
  const goBack = () => goTo(stepBack(get()));

  engine.onEnded(() => {
    const { queue, index, stayOnTrack, repeat } = get();
    if (!queue.length) return;
    // Stay-on-track mode: never leave this song's container (and never cycle versions).
    // Both repeat 'one' and 'all' loop this track; 'off' stops at the end.
    if (repeat === 'one' || (stayOnTrack && repeat !== 'off')) return replayCurrent();
    const next = stayOnTrack ? null : pickNext();
    if (next === index) return replayCurrent();
    if (next != null) return skipTo(next);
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
    matched: null,
    sped: null,
    keepPitch: false,
    shuffle: false,
    followPlayback: false,
    stayOnTrack: false,
    repeat: 'off' as RepeatMode,
    upNext: null,
    before: null,
    elsewhere: false,

    async playTracks(trackIds, startIndex, from = null, versions = {}) {
      const items: QueueItem[] = [];
      let start = 0;
      trackIds.forEach((id, i) => {
        const t = trackById(id);
        if (!t?.currentVersion) return;
        if (i === startIndex) start = items.length;
        const version = versions[id] ?? t.currentVersion;
        items.push({ trackId: id, version, ...(version.id === t.currentVersion.id ? {} : { pinned: true }) });
      });
      if (!items.length) return;
      set({ from });
      const line = begin(items, startIndex == null ? undefined : start, get().shuffle, get());
      await load(line.queue, line.index);
    },

    async playVersion(trackId, version, atSeconds, tempo = [undefined, undefined]) {
      const pinned = trackById(trackId)?.currentVersion?.id !== version.id;
      const { queue, index, loop } = get();
      const now = queue[index];
      // Comparing versions or stems of the song that's on: swap it in place, the rest of the queue stays.
      if (now && songOf(now.trackId) === songOf(trackId)) {
        if (loop?.trackId === now.trackId) set({ loop: { ...mapLoop(loop, tempo[0] ?? now.version, tempo[1] ?? version), trackId } });
        // Playing all the stems, it's further along in there already.
        const there = now.trackId === trackId ? -1 : queue.findIndex((q) => q.trackId === trackId);
        const at = there < 0 ? index : there;
        await load(
          queue.map((q, i) => (i === at ? { ...q, trackId, version, pinned } : q)),
          at,
          atSeconds,
        );
        return;
      }
      set({ from: null });
      const line = begin([{ trackId, version, pinned }], 0, false, get());
      await load(line.queue, line.index, atSeconds);
    },

    restore(queue, index, position, duration, loop, from = null) {
      const item = queue[index];
      if (!item || get().queue.length) return;
      const length = item.version.durationMs ? item.version.durationMs / 1000 : duration;
      // A newer mix may have come in meanwhile, and be shorter.
      set({ ...complete({ queue, index }, get().shuffle), from, position: length && position >= length ? 0 : position, duration: length, loop: loop?.trackId === item.trackId ? loop : null });
      lineUp();
      // The keyboard's play key already works.
      if (Platform.OS === 'web') engine.setNowPlaying(metadataFor(item), get().upNext != null, queue.length > 1);
    },

    async take({ queue, index, position, ...how }, play) {
      if (!queue[index]) return;
      // (An older Pocket doesn't say how fast.)
      set({ ...how, sped: how.sped ?? null });
      const duration = (queue[index].version.durationMs ?? 0) / 1000;
      const line = complete({ queue, index }, how.shuffle);
      if (play) return load(line.queue, line.index, position);
      token++;
      loaded = false;
      ended = false;
      stopPolling();
      engine.stop();
      set({ ...line, position, duration, playing: false, buffering: false });
      lineUp();
      if (Platform.OS === 'web') engine.setNowPlaying(metadataFor(line.queue[line.index]), get().upNext != null, line.queue.length > 1);
    },

    toggleShuffle() {
      const shuffle = !get().shuffle;
      set({ shuffle });
      if (get().queue.length) rearrange(shuffle ? shuffled(get()) : unshuffled(get()));
      void kv.set(SHUFFLE_KEY, shuffle);
    },

    reshuffle() {
      if (get().queue.length) rearrange(reshuffled(get()));
    },

    addToQueue(trackIds) {
      const items = trackIds.flatMap((trackId): QueueItem[] => {
        const version = trackById(trackId)?.currentVersion;
        return version ? [{ trackId, version, added: true }] : [];
      });
      if (!items.length) return;
      if (get().queue.length) return rearrange(add(get(), items));
      // Nothing was on: ready to play, without starting by itself.
      set({ queue: items, index: 0, from: null, position: 0, duration: (items[0]!.version.durationMs ?? 0) / 1000 });
      lineUp();
    },

    playQueued(i, trackId) {
      if (get().queue[i]?.trackId === trackId) skipTo(i);
    },

    moveQueued(from, to, trackId) {
      const { queue, repeat } = get();
      if (queue[coming(get(), repeat)[from] ?? -1]?.trackId === trackId) rearrange(move(get(), repeat, from, to));
    },

    removeQueued(gone, trackIds) {
      const { queue } = get();
      if (gone.every((i, n) => queue[i]?.trackId === trackIds[n])) rearrange(without(get(), gone));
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
        // Exactly where it stopped, right away: `position` is a bit older.
        set({ playing: false, position: engine.now?.() ?? get().position });
        tick();
        return;
      }
      if (ended && !get().stayOnTrack && get().queue.length > 1) {
        // Something was added since: on with that. Or else from the top.
        const { queue, index, shuffle } = get();
        return queue[index + 1] ? skipTo(index + 1) : goTo(again(queue, shuffle));
      }
      if (ended) {
        ended = false;
        engine.seek(0);
      }
      engine.play();
      set({ playing: true });
      startPolling();
      // The phone only says where it is when it's asked: a few times quickly, so the playhead sets off with the sound.
      if (!engine.now) for (const ms of [40, 80, 120, 160]) setTimeout(() => get().playing && tick(), ms);
    },
    next() {
      const upNext = get().upNext ?? pickNext();
      if (upNext != null) skipTo(upNext);
    },
    previous(song) {
      // (A button hands over its press.)
      if (song === true && get().index > 0) return goBack();
      // Like most players: restart the track unless we're near the start.
      if (get().position > 3 || get().index === 0) get().seek(0);
      else goBack();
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
      setInUse(null);
      set({ matched: null, sped: null });
      set({ queue: [], index: 0, from: null, upNext: null, before: null, playing: false, buffering: false, position: 0, duration: 0 });
    },
    setVolume(v) {
      const volume = Math.min(1, Math.max(0, v));
      const muted = volume === 0 ? get().muted : false;
      set({ volume, muted });
      applyVolume();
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
      applyVolume();
      void kv.set(VOLUME_KEY, { volume: get().volume, muted });
    },
    matchLoudness(matched) {
      set({ matched });
      applyVolume();
    },
    setSpeed(speed, keepPitch) {
      const item = current();
      if (!item) return;
      set({ sped: speed === 1 ? null : { trackId: songOf(item.trackId), speed, keepPitch }, keepPitch });
      if (loaded) applySpeed();
      void kv.set(PITCH_KEY, keepPitch);
    },
    dropMissing() {
      const { queue, index } = get();
      const kept = queue.map((_, i) => i).filter((i) => i === index || trackById(queue[i]!.trackId));
      if (kept.length === queue.length) return;
      rearrange({ queue: kept.map((i) => queue[i]!), index: kept.indexOf(index) });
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
        nextQueue.push(isOld ? { ...q, trackId: merged.id, version, pinned: merged.currentVersion?.id !== version.id } : q);
      });
      const nextIndex = indexMap.get(index) ?? 0;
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
void kv.get<boolean>(PITCH_KEY).then((on) => {
  if (on) usePlayer.setState({ keepPitch: true });
});
void kv.get<RepeatMode>(REPEAT_KEY).then((mode) => {
  if (mode === 'off' || mode === 'one' || mode === 'all') usePlayer.setState({ repeat: mode });
});

// Restore the volume slider position.
void kv.get<{ volume: number; muted: boolean }>(VOLUME_KEY).then((v) => {
  if (!v) return;
  usePlayer.setState({ volume: v.volume, muted: v.muted });
  applyVolume();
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
