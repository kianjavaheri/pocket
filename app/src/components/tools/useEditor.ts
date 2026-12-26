// What Trim and Chop both do: open the song's audio once, and play it in the regular player.
import type { Track, TrackVersion } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { openSong } from '@/lib/wavFiles';
import type { OpenFile } from '@/lib/wavFiles.types';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';

/** Opens the version's audio the first time it's needed, and lets go of it when the page closes. */
export function useOpenFile(track: Track, version: TrackVersion): () => Promise<OpenFile> {
  const file = useRef<Promise<OpenFile> | null>(null);
  useEffect(
    () => () => {
      file.current?.then((f) => f.dispose()).catch(() => {});
      file.current = null;
    },
    [],
  );
  return () => {
    file.current ??= (async () => {
      await useLibrary.getState().ensureFresh();
      // The link to the audio may have run out since the page was opened.
      const now = (await api.versions(track.id).catch(() => [])).find((v) => v.id === version.id);
      return openSong(now ?? version);
    })();
    // A failure can be tried again.
    file.current.catch(() => (file.current = null));
    return file.current;
  };
}

/** Runs one slow thing at a time and says what went wrong. `busy` is which one. */
export function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (what: string, job: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    try {
      await job();
    } catch (e) {
      ui.toast((e as Error).message || 'That didn’t work. Try again.');
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export function usePreview(track: Track, version: TrackVersion) {
  const isOn = (s: ReturnType<typeof usePlayer.getState>) => s.queue[s.index]?.version.id === version.id;
  const on = usePlayer(isOn);
  const position = usePlayer((s) => (isOn(s) ? s.position : 0));
  const playing = usePlayer((s) => isOn(s) && s.playing);
  const buffering = usePlayer((s) => isOn(s) && s.buffering);
  /** Where the playhead is while something else (or nothing) is in the player. */
  const [cursor, setCursor] = useState(0);

  // A loop made here is for listening while editing: it doesn't stay on the song.
  useFocusEffect(
    useCallback(
      () => () => {
        const p = usePlayer.getState();
        if (p.loop?.trackId === track.id) p.setLoop(null);
      },
      [track.id],
    ),
  );

  return {
    on,
    playing,
    buffering,
    position: on ? position : cursor,
    seek(t: number) {
      if (on) usePlayer.getState().seek(t);
      else setCursor(t);
    },
    toggle() {
      if (on) usePlayer.getState().toggle();
      else void usePlayer.getState().playVersion(track.id, version, cursor);
    },
    /** Plays from a moment, going round between `start` and `end` if there's a region. */
    playFrom(t: number, region: { start: number; end: number } | null) {
      const p = usePlayer.getState();
      p.setLoop(region ? { trackId: track.id, ...region } : null);
      if (!on) return void p.playVersion(track.id, version, t);
      p.seek(t);
      if (!usePlayer.getState().playing) p.toggle();
    },
    /** Moves the region while it's playing. */
    setRegion(region: { start: number; end: number } | null, dragging = false) {
      if (on && usePlayer.getState().loop) usePlayer.getState().setLoop(region ? { trackId: track.id, ...region } : null, dragging);
    },
  };
}

/** 1:02.345 */
export function exactTime(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}
