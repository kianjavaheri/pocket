import type { Note, Track } from '@shared/types';
import { router, useFocusEffect } from 'expo-router';
import { Check, ChevronRight } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { Cover } from '@/components/Cover';
import { Text, Touchable } from '@/components/primitives';
import { openTrackSheet } from '@/components/TrackSheet';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useTodos } from '@/stores/todos';
import { colors, fonts, formatDuration } from '@/theme';

const web = Platform.OS === 'web';
const TODO_COLOR = '#F2B880';

/** Every open to-do, grouped by track (most recently worked-on first), plus a quiet "Done" list. */
export default function TodoScreen() {
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const { items, loaded } = useTodos();
  const tracks = useLibrary((s) => s.tracks);
  const [refreshing, setRefreshing] = useState(false);
  const [showDone, setShowDone] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void useTodos.getState().refresh();
    }, []),
  );

  const byId = new Map(tracks.map((t) => [t.id, t]));
  const open = items.filter((n) => n.doneAt == null && byId.has(n.trackId));
  const done = items.filter((n) => n.doneAt != null && byId.has(n.trackId)).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));

  const groups = new Map<string, Note[]>();
  for (const n of open) groups.set(n.trackId, [...(groups.get(n.trackId) ?? []), n]);
  const ordered = [...groups.entries()]
    .map(([id, notes]) => ({ track: byId.get(id)!, notes: notes.sort((a, b) => a.atMs - b.atMs) }))
    .sort((a, b) => b.track.updatedAt - a.track.updatedAt);

  const refresh = async () => {
    setRefreshing(true);
    await useTodos.getState().refresh();
    setRefreshing(false);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={web ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' } : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
        refreshControl={web ? undefined : <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.textDim} />}>
        <View style={web ? { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginBottom: 18 } : styles.titleRow}>
          <Text style={web ? styles.webTitle : styles.title}>To-do</Text>
          {open.length ? <Text style={styles.count}>{open.length}</Text> : null}
        </View>

        {loaded && !ordered.length ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text variant="heading">All clear</Text>
            <Text variant="caption">Notes that need fixing show up here.</Text>
          </View>
        ) : null}

        {ordered.map(({ track, notes }) => (
          <View key={track.id} style={{ marginBottom: web ? 22 : 26 }}>
            <Touchable onPress={() => openTrack(track)} style={styles.groupHead} accessibilityLabel={`Open ${track.title}`}>
              <Cover title={track.title} url={track.coverUrl} size={web ? 24 : 28} radius={5} />
              <Text numberOfLines={1} style={styles.groupTitle}>
                {track.title}
              </Text>
              <ChevronRight size={web ? 13 : 16} color={colors.textFaint} strokeWidth={2} />
            </Touchable>
            {notes.map((n) => (
              <TodoRow key={n.id} note={n} track={track} />
            ))}
          </View>
        ))}

        {done.length ? (
          <View style={{ marginTop: 6 }}>
            <Touchable onPress={() => setShowDone(!showDone)} style={styles.groupHead}>
              <Text style={[styles.groupTitle, { color: colors.textDim, flex: 0 }]}>Done</Text>
              <Text style={{ fontSize: web ? 12 : 13, color: colors.textFaint }}>{done.length}</Text>
              <ChevronRight size={web ? 13 : 16} color={colors.textFaint} strokeWidth={2} style={{ transform: [{ rotate: showDone ? '90deg' : '0deg' }] }} />
            </Touchable>
            {showDone ? done.map((n) => <TodoRow key={n.id} note={n} track={byId.get(n.trackId)!} showTrack />) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function TodoRow({ note, track, showTrack }: { note: Note; track: Track; showTrack?: boolean }) {
  const done = note.doneAt != null;
  const size = web ? 15 : 20;
  const time = note.endMs != null ? `${formatDuration(note.atMs)}–${formatDuration(note.endMs)}` : formatDuration(note.atMs);
  const older = !!note.versionId && note.versionId !== track.currentVersion?.id;
  return (
    <Touchable onPress={() => playAt(track, note)} onLongPress={() => openTrack(track)} style={styles.row}>
      <Touchable onPress={() => void useTodos.getState().setDone(note, !done)} haptics hitSlop={12} accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} style={{ marginTop: web ? 1 : 0 }}>
        <View style={[styles.check, { width: size, height: size, borderRadius: size / 2 }, done && { backgroundColor: colors.textFaint, borderColor: colors.textFaint }]}>
          {done ? <Check size={size - 7} color={colors.bg} strokeWidth={3} /> : null}
        </View>
      </Touchable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.body, done && { color: colors.textFaint, textDecorationLine: 'line-through' }]}>{note.body}</Text>
        <Text style={styles.meta}>
          {[showTrack ? track.title : null, time, older ? 'older version' : null, note.authorName].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Touchable>
  );
}

function openTrack(track: Track) {
  if (web || !openTrackSheet(track.id)) router.push(`/track/${track.id}`);
}

/** Jump to the note: play the track from that spot and open it. */
function playAt(track: Track, note: Note) {
  const player = usePlayer.getState();
  const at = note.atMs / 1000;
  if (player.queue[player.index]?.trackId === track.id) {
    player.seek(at);
    if (!player.playing) player.toggle();
  } else if (track.currentVersion) {
    void player.playVersion(track.id, track.currentVersion, at);
  }
  openTrack(track);
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, height: 48, paddingLeft: 0, marginBottom: 8 },
  title: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.8, color: colors.text, lineHeight: 48 },
  webTitle: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: -0.7, color: colors.text },
  count: { fontFamily: fonts.medium, fontSize: web ? 14 : 17, color: colors.textFaint },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 10, paddingVertical: web ? 4 : 6, marginBottom: web ? 2 : 4 },
  groupTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: web ? 13 : 15, color: colors.text },
  row: { flexDirection: 'row', gap: web ? 10 : 12, paddingVertical: web ? 6 : 9, paddingLeft: web ? 7 : 4 },
  check: { borderWidth: 1.5, borderColor: TODO_COLOR, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: web ? 13 : 15, lineHeight: web ? 18 : 20, color: colors.text },
  meta: { fontSize: web ? 11 : 12.5, color: colors.textFaint, marginTop: 2, fontVariant: ['tabular-nums'] },
});
