// Stems: parts of a song ("chowa_8 drums" under "chowa"). Filing, unfiling and review of maybes.
import type { Track } from '@shared/types';
import { router } from 'expo-router';
import { Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { Field, Text, Touchable } from './primitives';
import { openTrackSheet } from './TrackSheet';

const web = Platform.OS === 'web';
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');

export const stemCountLabel = (n: number) => `${n} ${n === 1 ? 'stem' : 'stems'}`;

export function openTrack(id: string) {
  if (!web && openTrackSheet(id)) return;
  router.push(`/track/${id}`);
}

/** Play a song's stems in order, starting at `index`. */
export const playStems = (stems: Track[], index: number) => void usePlayer.getState().playTracks(stems.map((t) => t.id), index);

async function setParent(track: Track, parentId: string | null, done: string) {
  try {
    const t = await api.setTrackParent(track.id, parentId);
    if (t) useLibrary.getState().upsertTrack(t);
    else useLibrary.getState().removeTrack(track.id); // folded into a stem with the same name
    void useLibrary.getState().refresh();
    ui.toast(done);
  } catch (e) {
    report(e);
  }
}

export const makeOwnSong = (stem: Track) => setParent(stem, null, 'Moved to your library');
export const fileUnder = (track: Track, song: Track) => setParent(track, song.id, `Filed under ${song.title}`);

export function confirmSuggestion(track: Track) {
  const song = track.suggestedParentId ? trackById(track.suggestedParentId) : undefined;
  if (song) void fileUnder(track, song);
}
export const dismissSuggestion = (track: Track) => setParent(track, null, 'Kept as its own song');

/** Pick the song a track (or stem) belongs to. */
export function openMoveToSong(track: Track, currentSongId?: string | null) {
  ui.custom({
    title: track.parentId ? 'Move stem to…' : 'Stem of…',
    width: 340,
    render: () => <SongPicker exclude={[track.id, currentSongId ?? '']} onPick={(song) => void fileUnder(track, song)} />,
  });
}

function SongPicker({ exclude, onPick }: { exclude: string[]; onPick: (song: Track) => void }) {
  const tracks = useLibrary((s) => s.tracks);
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return tracks.filter((t) => !exclude.includes(t.id) && (!query || t.title.toLowerCase().includes(query))).slice(0, 200);
  }, [tracks, q, exclude]);
  return (
    <View style={{ gap: 8, paddingTop: 2 }}>
      <View style={{ justifyContent: 'center' }}>
        <Field value={q} onChangeText={setQ} placeholder="Search songs" autoFocus={web} style={{ paddingLeft: 30 }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 10 }}>
          <Search size={13} color={colors.textFaint} strokeWidth={2} />
        </View>
      </View>
      <ScrollView style={{ maxHeight: web ? 320 : 380 }} keyboardShouldPersistTaps="handled">
        {list.map((t) => (
          <Touchable
            key={t.id}
            onPress={() => {
              ui.dismiss();
              onPick(t);
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 5 : 7 }}>
            <Cover title={t.title} url={t.coverUrl} size={web ? 26 : 34} radius={5} />
            <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.text }}>
              {t.title}
            </Text>
          </Touchable>
        ))}
        {!list.length ? <Text variant="caption" style={{ paddingVertical: 12 }}>No songs match.</Text> : null}
      </ScrollView>
    </View>
  );
}
