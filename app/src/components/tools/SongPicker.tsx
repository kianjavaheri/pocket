// Picking a song from the library, for the editor.
import { type Track, versionTag } from '@shared/types';
import { useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { isTouchBrowser } from '@/lib/device';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors } from '@/theme';
import { Cover } from '../Cover';
import { Field, Text, Touchable } from '../primitives';
import { SheetScroll } from '../SheetScroll';

const web = Platform.OS === 'web';
const SHOWN = 200;
/** The search field and the gap under it. */
const FIELD = web ? 42 : 54;
/** On the web: the dialog's title and edges, and some room around it. */
const AROUND = 124;
const ROW_H = web ? 48 : 52;

export function SongPicker({ onPick }: { onPick: (t: Track) => void }) {
  const [query, setQuery] = useState('');
  const { height } = useWindowDimensions();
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
  // As tall as the list needs, on screen. It stays that way while you search, so the field doesn't move.
  const max = web ? Math.max(140, Math.min(isTouchBrowser ? 640 : 460, height - AROUND - FIELD)) : 520;
  const steady = web ? Math.min(max, songs.length * ROW_H) : undefined;
  return (
    <View style={{ gap: 8 }}>
      <Field value={query} onChangeText={setQuery} placeholder="Which song?" autoCorrect={false} autoFocus={web && !isTouchBrowser} onSubmitEditing={() => found[0] && onPick(found[0])} />
      <View style={{ minHeight: steady }}>
        <SheetScroll max={max} reserve={FIELD}>
          {found.slice(0, SHOWN).map((t) => (
            <Touchable key={t.id} onPress={() => onPick(t)} style={styles.row}>
              <Cover title={t.title} url={t.coverUrl} size={36} />
              <Text numberOfLines={1} style={{ flex: 1 }}>
                {t.parentId ? `${titles.get(t.parentId) ?? ''} · ${t.title}` : t.title}
              </Text>
              <Text variant="caption">{t.id === playingId ? 'In the player' : versionTag(t.currentVersion!)}</Text>
            </Touchable>
          ))}
          {!found.length ? <Text variant="caption">{q ? 'No song by that name.' : 'Add a song to your library first.'}</Text> : null}
          {found.length > SHOWN ? <Text variant="caption">Search to see the rest.</Text> : null}
        </SheetScroll>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW_H },
});
