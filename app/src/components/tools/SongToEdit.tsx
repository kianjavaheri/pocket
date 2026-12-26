// Picking the song (and which version of it) for Trim and Chop.
import type { Track, TrackVersion } from '@shared/types';
import { ChevronsUpDown } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { api } from '@/lib/api';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';
import { Cover } from '../Cover';
import { Button, Field, Text, Touchable } from '../primitives';

const web = Platform.OS === 'web';
const SHOWN = 40;

export function SongToEdit({ children }: { children: (track: Track, version: TrackVersion, duration: number) => ReactNode }) {
  const [picked, setPicked] = useState<{ id: string; version: TrackVersion } | null>(null);
  const track = useLibrary((s) => (picked ? (s.tracks.find((t) => t.id === picked.id) ?? s.stems.find((t) => t.id === picked.id)) : undefined));

  if (!picked || !track) return <SongPicker onPick={(t) => t.currentVersion && setPicked({ id: t.id, version: t.currentVersion })} />;
  const { version } = picked;

  const chooseVersion = async () => {
    const versions = await api.versions(track.id).catch(() => null);
    if (!versions) return ui.toast('Couldn’t load the versions. Try again.');
    ui.actions({
      title: 'Version to work on',
      actions: versions.map((v) => ({ label: `v${v.versionNumber} · ${v.filename}`, selected: v.id === version.id, onPress: () => setPicked({ id: track.id, version: v }) })),
    });
  };

  return (
    <View style={{ gap: 20 }}>
      <View style={styles.head}>
        <Cover title={track.title} url={track.coverUrl} size={48} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 16 }}>
            {track.title}
          </Text>
          <Touchable onPress={() => void chooseVersion()} disabled={track.versionCount < 2} accessibilityLabel="Choose the version" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}>
            <Text variant="caption">
              v{version.versionNumber} · {formatDuration(version.durationMs ?? 0)}
            </Text>
            {track.versionCount > 1 ? <ChevronsUpDown size={12} color={colors.textFaint} strokeWidth={2} /> : null}
          </Touchable>
        </View>
        <Button title="Other song" size="sm" variant="secondary" onPress={() => setPicked(null)} />
      </View>
      <WithDuration key={version.id} version={version}>
        {(duration) => children(track, version, duration)}
      </WithDuration>
    </View>
  );
}

/** A few old uploads have no length on file: the player finds it out. */
function WithDuration({ version, children }: { version: TrackVersion; children: (duration: number) => ReactNode }) {
  const played = usePlayer((s) => (s.queue[s.index]?.version.id === version.id ? s.duration : 0));
  const [known, setKnown] = useState((version.durationMs ?? 0) / 1000);
  // Kept: playing something else doesn't make the page go away.
  if (!known && played) setKnown(played);
  if (known) return children(known);
  return (
    <Text variant="caption" style={{ lineHeight: 19 }}>
      Pocket doesn’t know how long this version is yet. Play it once, then come back.
    </Text>
  );
}

function SongPicker({ onPick }: { onPick: (t: Track) => void }) {
  const [query, setQuery] = useState('');
  const songs = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const loaded = useLibrary((s) => s.loaded);
  const playingId = usePlayer((s) => s.queue[s.index]?.trackId);
  const q = query.trim().toLowerCase();
  const titles = new Map(songs.map((t) => [t.id, t.title]));
  const found = [...songs, ...(q ? stems : [])]
    .filter((t) => t.currentVersion && (!q || `${t.title} ${titles.get(t.parentId ?? '') ?? ''}`.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.id === playingId) - Number(a.id === playingId) || b.updatedAt - a.updatedAt);

  if (!loaded && !songs.length) return <ActivityIndicator color={colors.textDim} style={{ marginTop: 30 }} />;
  return (
    <View style={{ gap: 8 }}>
      <Field value={query} onChangeText={setQuery} placeholder="Which song?" autoCorrect={false} autoFocus={web} onSubmitEditing={() => found[0] && onPick(found[0])} />
      <View>
        {found.slice(0, SHOWN).map((t) => (
          <Touchable key={t.id} onPress={() => onPick(t)} style={styles.row}>
            <Cover title={t.title} url={t.coverUrl} size={36} />
            <Text numberOfLines={1} style={{ flex: 1 }}>
              {t.parentId ? `${titles.get(t.parentId) ?? ''} · ${t.title}` : t.title}
            </Text>
            <Text variant="caption">{t.id === playingId ? 'In the player' : `v${t.currentVersion!.versionNumber}`}</Text>
          </Touchable>
        ))}
      </View>
      {!found.length ? <Text variant="caption">{q ? 'No song by that name.' : 'Add a song to your library first.'}</Text> : null}
      {found.length > SHOWN ? <Text variant="caption">Search to see the rest.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: web ? 6 : 8 },
});
