// Picking a song from the library, and which version of it, for the editor.
import { formatDuration } from '@shared/design';
import { type Track, type TrackVersion, versionFile, versionTag, versionTitle } from '@shared/types';
import { ChevronLeft } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { ago } from '@/lib/ago';
import { api } from '@/lib/api';
import { isTouchBrowser } from '@/lib/device';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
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

export function SongPicker({ onPick }: { onPick: (t: Track, v: TrackVersion) => void }) {
  const [query, setQuery] = useState('');
  /** A song with several versions was picked: now which one. */
  const [song, setSong] = useState<Track | null>(null);
  const pick = (t: Track) => (t.versionCount > 1 ? setSong(t) : t.currentVersion && onPick(t, t.currentVersion));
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
  if (song) return <VersionPicker song={song} onBack={() => setSong(null)} onPick={(v) => onPick(song, v)} />;
  // As tall as the list needs, on screen. It stays that way while you search, so the field doesn't move.
  const max = web ? Math.max(140, Math.min(isTouchBrowser ? 640 : 460, height - AROUND - FIELD)) : 520;
  const steady = web ? Math.min(max, songs.length * ROW_H) : undefined;
  return (
    <View style={{ gap: 8 }}>
      <Field value={query} onChangeText={setQuery} placeholder="Which song?" autoCorrect={false} autoFocus={web && !isTouchBrowser} onSubmitEditing={() => found[0] && pick(found[0])} />
      <View style={{ minHeight: steady }}>
        <SheetScroll max={max} reserve={FIELD}>
          {found.slice(0, SHOWN).map((t) => (
            <Touchable key={t.id} onPress={() => pick(t)} style={styles.row}>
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

function VersionPicker({ song, onBack, onPick }: { song: Track; onBack: () => void; onPick: (v: TrackVersion) => void }) {
  const { height } = useWindowDimensions();
  const [versions, setVersions] = useState<TrackVersion[] | null>(null);
  useEffect(() => {
    let gone = false;
    api.versions(song.id).then(
      (all) => !gone && setVersions([...all].sort((a, b) => b.versionNumber - a.versionNumber)),
      // Offline: the one that's known.
      () => !gone && setVersions(song.currentVersion ? [song.currentVersion] : []),
    );
    return () => void (gone = true);
  }, [song]);
  const row = (v: TrackVersion, latest: boolean) => (
    <Touchable key={v.id} onPress={() => onPick(v)} accessibilityLabel={latest ? `Latest version, ${versionTitle(v)}` : versionTitle(v)} style={[styles.version, latest && styles.latest]}>
      <View style={{ flex: 1, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontFamily: latest ? fonts.semibold : fonts.medium }}>
          {latest ? 'Latest version' : versionTitle(v)}
        </Text>
        <Text variant="caption" numberOfLines={1}>
          {[latest ? versionTag(v) : null, versionFile(v), formatDuration(v.durationMs)].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Text variant="caption">{!latest && v.id === song.currentVersion?.id ? 'Current' : ago(v.createdAt)}</Text>
    </Touchable>
  );
  const [latest, ...others] = versions ?? [];
  return (
    <View style={{ gap: 8 }}>
      <Touchable onPress={onBack} accessibilityLabel="Back to the songs" style={styles.back}>
        <ChevronLeft size={18} color={colors.textDim} strokeWidth={2} />
        <Cover title={song.title} url={song.coverUrl} size={28} />
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.semibold }}>
          {song.title}
        </Text>
      </Touchable>
      {!versions ? <ActivityIndicator color={colors.textDim} style={{ marginVertical: 24 }} /> : null}
      {latest ? row(latest, true) : null}
      {others.length ? (
        <>
          <Text variant="caption" style={{ marginTop: 6 }}>
            Or a different one
          </Text>
          <SheetScroll max={web ? Math.max(140, Math.min(360, height - 330)) : 380} reserve={150}>
            {others.map((v) => row(v, false))}
          </SheetScroll>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  back: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40 },
  version: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: web ? 46 : 54, paddingVertical: 5 },
  latest: { backgroundColor: colors.surfaceHigh, borderRadius: 10, paddingHorizontal: 12, minHeight: web ? 52 : 60 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW_H },
});
