import type { Track, TrackVersion } from '@shared/types';
import { type AudioPlaylist, createAudioPlaylist, setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { api } from '@/lib/api';
import { backfillWaveform } from '@/lib/backfill';
import { kv } from '@/lib/storage';
import { useAuth } from './auth';
import { useDownloads } from './downloads';
import { trackById, useLibrary } from './library';

export interface QueueItem {
  trackId: string;
  /** Specific version to play (e.g. comparing an older mix); defaults to the current version. */
  version: TrackVersion;
}

interface PlayerState {
  queue: QueueItem[];
  index: number;
  playing: boolean;
  buffering: boolean;
  position: number; // seconds
  duration: number; // seconds
  volume: number; // 0..1
  muted: boolean;

  playTracks(trackIds: string[], startIndex?: number): Promise<void>;
  playVersion(trackId: string, version: TrackVersion, atSeconds?: number): Promise<void>;
  toggle(): void;
  next(): void;
  previous(): void;
  seek(seconds: number): void;
  stop(): void;
  setVolume(v: number): void;
  toggleMute(): void;
}

const VOLUME_KEY = 'pocket.volume';
let playlist: AudioPlaylist | null = null;
let modeSet = false;
/** The user asked for playback (we only show a spinner while this is true). */
let wantsPlay = false;
/**
 * The queue played to the end. expo-audio's AVQueuePlayer drops the finished item then, after which it
 * reports isBuffering forever and play() is a no-op, so the queue has to be rebuilt before replaying.
 */
let ended = false;
/** Ignore stale status ticks while an async seekTo() is in flight so the playhead doesn't flash back. */
let seekTarget: number | null = null;
let seekUntil = 0;
let seekSeq = 0;
const patched = new Set<string>();

function sourceFor(item: QueueItem) {
  const local = useDownloads.getState().localUri(item.version.id);
  return { uri: local ?? item.version.url, name: trackById(item.trackId)?.title };
}

function metadataFor(item: QueueItem | undefined) {
  const t = item ? trackById(item.trackId) : undefined;
  return {
    title: t?.title ?? 'Pocket',
    artist: useAuth.getState().user?.displayName ?? '',
    albumTitle: item && item.version.versionNumber > 1 ? `v${item.version.versionNumber}` : 'Pocket',
    artworkUrl: t?.coverUrl ?? undefined,
  };
}

export const usePlayer = create<PlayerState>((set, get) => {
  const current = () => get().queue[get().index];

  const ensurePlaylist = async () => {
    if (!modeSet && Platform.OS !== 'web') {
      modeSet = true;
      // doNotMix is required for lock-screen controls; shouldPlayInBackground keeps music going.
      await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
    }
    if (playlist) return playlist;
    playlist = createAudioPlaylist({ updateInterval: 250 });
    playlist.volume = get().volume;
    playlist.muted = get().muted;
    playlist.addListener('playlistStatusUpdate', (s) => {
      if (s.didJustFinish && s.currentIndex >= s.trackCount - 1) {
        ended = true;
        wantsPlay = false;
        seekTarget = null;
      }
      if (s.playing) ended = false;
      let position = ended ? 0 : s.currentTime;
      if (seekTarget !== null) {
        if (Math.abs(s.currentTime - seekTarget) < 1.5 || Date.now() >= seekUntil) {
          seekTarget = null;
        } else {
          position = get().position;
        }
      }
      set({
        playing: s.playing,
        buffering: wantsPlay && !ended && !s.playing && s.isBuffering,
        position,
        duration: s.duration || get().duration,
      });
      // Fill in duration for uploads that couldn't be analyzed (e.g. imported on iPhone).
      const item = current();
      if (item && s.duration > 0 && item.version.durationMs == null && !patched.has(item.version.id)) {
        patched.add(item.version.id);
        void persistVersionPatch(item.trackId, item.version.id, { durationMs: Math.round(s.duration * 1000) });
      }
    });
    playlist.addListener('trackChanged', ({ currentIndex }) => {
      seekTarget = null;
      set({ index: currentIndex, position: 0, duration: (get().queue[currentIndex]?.version.durationMs ?? 0) / 1000 });
      playlist?.updateLockScreenMetadata(metadataFor(get().queue[currentIndex]));
      onItemStarted(get().queue[currentIndex]);
    });
    return playlist;
  };

  const load = async (queue: QueueItem[], index: number, atSeconds = 0) => {
    if (!queue.length) return;
    await useLibrary.getState().ensureFresh(); // make sure stream URLs haven't expired
    // Re-resolve versions after a possible refresh (signed URLs rotate).
    const fresh = queue.map((q) => {
      const t = trackById(q.trackId);
      if (t?.currentVersion?.id === q.version.id) return { ...q, version: t.currentVersion };
      return q;
    });
    const pl = await ensurePlaylist();
    wantsPlay = true;
    ended = false;
    set({ buffering: true });
    pl.pause();
    pl.clear();
    for (const item of fresh) pl.add(sourceFor(item));
    set({ queue: fresh, index, position: atSeconds, duration: (fresh[index]!.version.durationMs ?? 0) / 1000 });
    pl.skipTo(index);
    if (atSeconds) {
      seekTarget = atSeconds;
      seekUntil = Date.now() + 2000;
      await pl.seekTo(atSeconds);
      if (seekTarget === atSeconds) seekUntil = Math.min(seekUntil, Date.now() + 350);
    } else {
      seekTarget = null;
    }
    pl.play();
    pl.setActiveForLockScreen(true, metadataFor(fresh[index]), {
      showNextTrack: fresh.length > 1,
      showPreviousTrack: fresh.length > 1,
    });
    onItemStarted(fresh[index]);
  };

  return {
    queue: [],
    index: 0,
    playing: false,
    buffering: false,
    position: 0,
    duration: 0,
    volume: 1,
    muted: false,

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
      if (!playlist || !get().queue.length) return;
      if (get().playing || get().buffering) {
        wantsPlay = false;
        set({ buffering: false });
        playlist.pause();
        return;
      }
      revive();
      wantsPlay = true;
      playlist.play();
    },
    next() {
      playlist?.next();
    },
    previous() {
      if (!playlist) return;
      if (revive()) return void playlist.play();
      // Like most players: restart the track unless we're near the start.
      if (get().position > 3 || get().index === 0) get().seek(0);
      else playlist.previous();
    },
    seek(seconds) {
      const seq = ++seekSeq;
      seekTarget = seconds;
      seekUntil = Date.now() + 1200;
      set({ position: seconds });
      revive();
      const pl = playlist;
      if (!pl) {
        seekTarget = null;
        return;
      }
      void pl.seekTo(seconds).finally(() => {
        if (seekSeq === seq && seekTarget !== null) {
          seekUntil = Math.min(seekUntil, Date.now() + 350);
        }
      });
    },
    stop() {
      wantsPlay = false;
      ended = false;
      seekTarget = null;
      playlist?.pause();
      playlist?.clearLockScreenControls();
      playlist?.clear();
      set({ queue: [], index: 0, playing: false, position: 0, duration: 0 });
    },
    setVolume(v) {
      const volume = Math.min(1, Math.max(0, v));
      set({ volume, muted: volume === 0 ? get().muted : false });
      if (playlist) {
        playlist.volume = volume;
        playlist.muted = get().muted;
      }
      void kv.set(VOLUME_KEY, { volume, muted: get().muted });
    },
    toggleMute() {
      const muted = !get().muted;
      set({ muted });
      if (playlist) playlist.muted = muted;
      void kv.set(VOLUME_KEY, { volume: get().volume, muted });
    },
  };
});

/** Rebuild the native queue if it ran out (or never loaded) so play/seek work again. */
function revive(): boolean {
  if (!playlist) return false;
  if (!ended && playlist.currentStatus.isLoaded) return false;
  ended = false;
  playlist.skipTo(usePlayer.getState().index);
  return true;
}

function onItemStarted(item: QueueItem | undefined) {
  if (!item || item.version.peaks || patched.has(`peaks:${item.version.id}`)) return;
  patched.add(`peaks:${item.version.id}`);
  const local = useDownloads.getState().localUri(item.version.id);
  void backfillWaveform(local ?? item.version.url, item.version.filename).then((peaks) => {
    if (peaks) void persistVersionPatch(item.trackId, item.version.id, { peaks });
  });
}

export async function persistVersionPatch(trackId: string, versionId: string, patch: { durationMs?: number; peaks?: number[] }) {
  try {
    const v = await api.patchVersion(trackId, versionId, patch);
    const t = trackById(trackId);
    if (t?.currentVersion?.id === versionId) useLibrary.getState().upsertTrack({ ...t, currentVersion: v });
    const q = usePlayer.getState().queue;
    usePlayer.setState({ queue: q.map((i) => (i.version.id === versionId ? { ...i, version: { ...i.version, ...patch } } : i)) });
  } catch {
    // Best-effort; another client will fill it in.
  }
}

export const useCurrentTrack = (): Track | undefined => {
  const item = usePlayer((s) => s.queue[s.index]);
  const track = useLibrary((s) => (item ? s.tracks.find((t) => t.id === item.trackId) : undefined));
  return track;
};

export const useCurrentItem = () => usePlayer((s) => s.queue[s.index]);

// Restore the desktop volume slider position.
void kv.get<{ volume: number; muted: boolean }>(VOLUME_KEY).then((v) => {
  if (v) usePlayer.setState({ volume: v.volume, muted: v.muted });
});
