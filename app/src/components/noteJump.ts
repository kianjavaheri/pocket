// From a note in a list to its moment in the song.
import type { Note, Track } from '@shared/types';
import { router } from 'expo-router';
import { Platform } from 'react-native';

import { usePlayer } from '@/stores/player';
import { openTrackSheet } from './TrackSheet';

export function openSong(track: Track) {
  if (Platform.OS === 'web' || !openTrackSheet(track.id)) router.push(`/track/${track.id}`);
}

/** Play the version it's about from that spot, and open the song. */
export function playAt(track: Track, note: Note, version = track.currentVersion) {
  const player = usePlayer.getState();
  const at = note.atMs / 1000;
  const on = player.queue[player.index];
  if (on?.trackId === track.id && on.version.id === version?.id) {
    player.seek(at);
    if (!player.playing && !player.buffering) player.toggle();
  } else if (version) {
    void player.playVersion(track.id, version, at);
  }
  openSong(track);
}
