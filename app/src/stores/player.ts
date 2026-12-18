import type { Track, TrackVersion } from '@shared/types';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';

import { api, type VersionPatch } from '@/lib/api';
import { backfillAnalysis } from '@/lib/backfill';
import { engine } from '@/lib/engine';
import type { EngineLoop, EngineSource } from '@/lib/engine.types';
import { markPlayed } from '@/lib/history';
import { patchFrom } from '@/lib/measure';
import { kv } from '@/lib/storage';
import { useAuth } from './auth';
import { useDownloads } from './downloads';
import { findTrack, trackById, useLibrary } from './library';
import { ui } from './ui';

export interface QueueItem {
  trackId: string;
  /** Specific version to play (e.g. comparing an older mix); defaults to the current version. */
  version: TrackVersion;
}

interface PlayerState {
  queue: QueueItem[];
  index: number;
  playing: boolean;
  /** Loading the track (first play downloads/decodes it; after that it's instant). */
  buffering: boolean;
  position: number; // seconds
  duration: number; // seconds
  volume: number; // 0..1
  muted: boolean;
  /** A/B loop on one track (seconds). Survives switching versions of that track. */
  loop: Loop | null;

  playTracks(trackIds: string[], startIndex?: number): Promise<void>;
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
}

export interface Loop {
  trackId: string;
  start: number;
  end: number;
}

const VOLUME_KEY = 'pocket.volume';
const POLL_MS = 200;

/** Bumped by every load/stop; a load that finishes after a newer one gives up. */
let token = 0;
/** Something is loaded in the engine and ready for play/seek. */
let loaded = false;
/** The queue played to the end: play starts it over. */
let ended = false;
let poll: ReturnType<typeof setInterval> | null = null;
let loopTimer: ReturnType<typeof setTimeout> | null = null;
const patched = new Set<string>();

const sourceOf = (v: TrackVersion): EngineSource => ({ id: v.id, url: v.url, filename: v.filename });

function metadataFor(item: QueueItem | undefined) {
  const t = item ? trackById(item.trackId) : undefined;
  return {
    title: t?.title ?? 'Pocket',
    artist: useAuth.getState().user?.displayName ?? '',
    album: item && item.version.versionNumber > 1 ? `v${item.version.versionNumber}` : 'Pocket',
    artworkUrl: t?.coverUrl ?? undefined,
  };
}

/** Load ahead (next in queue, the A/B partner) so pressing it is instant. Best-effort. */
export function prefetchVersion(version: TrackVersion | null | undefined) {
  if (version?.url) engine.prepare(sourceOf(version)).catch(() => {});
}

export const usePlayer = create<PlayerState>((set, get) => {
  const current = () => get().queue[get().index];
  const loopFor = (item: QueueItem | undefined): EngineLoop | null => {
    const l = get().loop;
    return l && item && l.trackId === item.trackId ? { start: l.start, end: l.end } : null;
  };

  const tick = () => {
    const my = token;
    void engine.status().then((s) => {
      if (my !== token || !loaded) return;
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
    set({ queue, index, position: atSeconds, duration: (queue[index].version.durationMs ?? 0) / 1000, playing: false, buffering: true });

    try {
      await useLibrary.getState().ensureFresh(); // make sure stream URLs haven't expired
      if (my !== token) return;
      // Re-resolve versions after a possible refresh (signed URLs rotate).
      const fresh = queue.map((q) => {
        const t = trackById(q.trackId);
        return t?.currentVersion?.id === q.version.id ? { ...q, version: t.currentVersion } : q;
      });
      const item = fresh[index]!;
      set({ queue: fresh });
      const duration = await engine.load(sourceOf(item.version), atSeconds, loopFor(item));
      if (my !== token) return;
      loaded = true;
      engine.play();
      set({ duration, playing: true, buffering: false });
      startPolling();
      engine.setNowPlaying(metadataFor(item), index < fresh.length - 1, fresh.length > 1);
      onItemStarted(item, duration);
      prefetchVersion(fresh[index + 1]?.version);
    } catch (e) {
      if (my !== token) return;
      set({ buffering: false, playing: false });
      ui.toast((e as Error).message || "Couldn't play this track.");
    }
  };

  const goTo = (i: number) => {
    const { queue } = get();
    if (queue[i]) void load(queue, i);
  };

  engine.onEnded(() => {
    const { index, queue } = get();
    if (index < queue.length - 1) return goTo(index + 1);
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
    if (command === 'play' && !p.playing) p.toggle();
    else if (command === 'pause' && p.playing) p.toggle();
    else if (command === 'toggle') p.toggle();
    else if (command === 'next') p.next();
    else if (command === 'previous') p.previous();
    else if (command === 'seek' && position != null) p.seek(position);
  });

  return {
    queue: [],
    index: 0,
    playing: false,
    buffering: false,
    position: 0,
    duration: 0,
    volume: 1,
    muted: false,
    loop: null,

    async playTracks(trackIds, startIndex = 0) {
      const items: QueueItem[] = [];
      let start = 0;
      trackIds.forEach((id, i) => {
        const t = trackById(id);
        if (!t?.currentVersion) return;
        if (i === startIndex) start = items.length;
        items.push({ trackId: id, version: t.currentVersion });
      });
      await load(items, start);
    },

    async playVersion(trackId, version, atSeconds) {
      await load([{ trackId, version }], 0, atSeconds);
    },

    toggle() {
      if (!get().queue.length) return;
      if (get().buffering) {
        // Tapped again while loading: cancel.
        token++;
        set({ buffering: false });
        return;
      }
      if (!loaded) return goTo(get().index);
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
        if (get().index !== 0) return goTo(0);
        engine.seek(0);
      }
      engine.play();
      set({ playing: true });
      startPolling();
    },
    next() {
      goTo(get().index + 1);
    },
    previous() {
      // Like most players: restart the track unless we're near the start.
      if (get().position > 3 || get().index === 0) get().seek(0);
      else goTo(get().index - 1);
    },
    seek(seconds) {
      const s = Math.max(0, Math.min(seconds, get().duration || seconds));
      const l = loopFor(current());
      ended = false;
      set({ position: l && s >= l.end ? l.start : s });
      if (loaded) engine.seek(s);
    },
    stop() {
      token++;
      loaded = false;
      ended = false;
      stopPolling();
      engine.stop();
      set({ queue: [], index: 0, playing: false, buffering: false, position: 0, duration: 0 });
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
      // Dragging a handle: settle on the final spot instead of re-arming the engine on every move.
      if (keepPlayhead) {
        loopTimer = setTimeout(() => {
          loopTimer = null;
          engine.setLoop(loopFor(current()));
        }, 90);
        return;
      }
      engine.setLoop(mine);
      if (mine) {
        const p = get().position;
        if (p < mine.start || p >= mine.end) get().seek(mine.start);
      }
    },
    toggleMute() {
      const muted = !get().muted;
      set({ muted });
      engine.setVolume(muted ? 0 : get().volume);
      void kv.set(VOLUME_KEY, { volume: get().volume, muted });
    },
  };
});

function onItemStarted(item: QueueItem, duration: number) {
  markPlayed(item.trackId);
  // Fill in duration for uploads that couldn't be analyzed (e.g. imported on iPhone).
  if (duration > 0 && item.version.durationMs == null && !patched.has(item.version.id)) {
    patched.add(item.version.id);
    void persistVersionPatch(item.trackId, item.version.id, { durationMs: Math.round(duration * 1000) });
  }
  if ((item.version.peaks && item.version.analyzed) || patched.has(`measure:${item.version.id}`)) return;
  // The phone now has the file locally (downloaded or cached for playback); web analyzes the stream.
  const local = engine.localFile(item.version.id) ?? useDownloads.getState().localUri(item.version.id);
  patched.add(`measure:${item.version.id}`);
  void backfillAnalysis(local ?? item.version.url, item.version.filename).then((a) => {
    const patch = a && patchFrom(item.version, a);
    if (patch && Object.keys(patch).length) void persistVersionPatch(item.trackId, item.version.id, patch);
  });
}

export async function persistVersionPatch(trackId: string, versionId: string, patch: VersionPatch) {
  try {
    const v = await api.patchVersion(trackId, versionId, patch);
    const t = trackById(trackId);
    if (t?.currentVersion?.id === versionId) useLibrary.getState().upsertTrack({ ...t, currentVersion: v });
    const q = usePlayer.getState().queue;
    usePlayer.setState({ queue: q.map((i) => (i.version.id === versionId ? { ...i, version: { ...i.version, ...v, url: i.version.url } } : i)) });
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

// Restore the volume slider position.
void kv.get<{ volume: number; muted: boolean }>(VOLUME_KEY).then((v) => {
  if (!v) return;
  usePlayer.setState({ volume: v.volume, muted: v.muted });
  engine.setVolume(v.muted ? 0 : v.volume);
});
