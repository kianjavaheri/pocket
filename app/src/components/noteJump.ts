// From a note in a list to its moment in the song.
import type { Track, TrackVersion } from '@shared/types';
import { router } from 'expo-router';
import { Platform } from 'react-native';

import { usePlayer } from '@/stores/player';
import { openTrackSheet } from './TrackSheet';

export function openSong(track: Track) {
  if (Platform.OS === 'web' || !openTrackSheet(track.id)) router.push(`/track/${track.id}`);
}

/** Play it from that spot, and stay where you are. */
export function hearAt(track: Track, ms: number, version: TrackVersion) {
  const player = usePlayer.getState();
  const on = player.queue[player.index];
  if (on?.trackId === track.id && on.version.id === version.id) {
    player.seek(ms / 1000);
    if (!player.playing && !player.buffering) player.toggle();
  } else void player.playVersion(track.id, version, ms / 1000);
}
