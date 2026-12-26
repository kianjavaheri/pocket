import { barText, gridOf, mapTime } from '@shared/bars';
import type { Note, Track, TrackVersion } from '@shared/types';
import { router, useFocusEffect } from 'expo-router';
import { Check, ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { Cover } from '@/components/Cover';
import { PageTitle } from '@/components/PageTitle';
import { Text, Touchable } from '@/components/primitives';
import { openTrackSheet } from '@/components/TrackSheet';
import { api } from '@/lib/api';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { useTodos } from '@/stores/todos';
import { colors, fonts, formatDuration } from '@/theme';

const web = Platform.OS === 'web';
const TODO_COLOR = '#F2B880';

/** To-dos grouped by track (most recently worked-on first). Finished ones stay in place, crossed out, for two weeks. */
export default function TodoScreen() {
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const { items, loaded } = useTodos();
  const songs = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const pull = usePullToRefresh(() => useTodos.getState().refresh());
  /** When this list was opened. Songs finished before that sink to the end; one you finish now stays put. */
  const [openedAt, setOpenedAt] = useState(() => Date.now());

  useFocusEffect(
    useCallback(() => {
      setOpenedAt(Date.now());
      void useTodos.getState().refresh();
    }, []),
  );
  // Seeing the list is reading it, including what arrives while it's open.
  useFocusEffect(
    useCallback(() => {
      if (items.length) void useTodos.getState().markSeen();
    }, [items]),
  );

  const byId = new Map([...songs, ...stems].map((t) => [t.id, t]));
  const here = items.filter((n) => byId.has(n.trackId));
  const open = here.filter((n) => n.doneAt == null);

  const groups = new Map<string, Note[]>();
  for (const n of here) groups.set(n.trackId, [...(groups.get(n.trackId) ?? []), n]);
  const ordered = [...groups.entries()]
    .map(([id, notes]) => ({
      track: byId.get(id)!,
      notes: notes.sort((a, b) => a.atMs - b.atMs),
      finished: notes.every((n) => n.doneAt != null && n.doneAt < openedAt),
    }))
    .sort((a, b) => Number(a.finished) - Number(b.finished) || b.track.updatedAt - a.track.updatedAt);

  // To-dos from an older version are shown at the same bar of the newest one, which takes knowing the older one too.
  const [versions, setVersions] = useState<Record<string, TrackVersion[]>>({});
  const need = ordered
    .filter(({ track, notes }) => gridOf(track.currentVersion) && notes.some((n) => isOlder(n, track) && !versions[track.id]?.some((v) => v.id === n.versionId)))
    .map(({ track }) => track.id)
    .join(' ');
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const id of need ? need.split(' ') : []) {
        const list = await api.versions(id).catch(() => null);
        if (!alive) return;
        if (list) setVersions((p) => ({ ...p, [id]: list }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [need]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={web ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' } : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
        refreshControl={web ? undefined : <RefreshControl {...pull} tintColor={colors.textDim} />}>
        <PageTitle title="To-do" count={open.length || undefined} back />

        {loaded && !ordered.length ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text variant="heading">All clear</Text>
            <Text variant="caption">Notes you mark as a to-do show up here.</Text>
          </View>
        ) : null}

        {ordered.map(({ track, notes }) => (
          <View key={track.id} style={{ marginBottom: web ? 18 : 16 }}>
            <Touchable onPress={() => openTrack(track)} style={styles.groupHead} accessibilityLabel={`Open ${track.title}`}>
              <Cover title={track.title} url={track.coverUrl} size={web ? 24 : 28} radius={5} />
              <Text numberOfLines={1} style={styles.groupTitle}>
                {track.title}
              </Text>
              <ChevronRight size={web ? 13 : 16} color={colors.textFaint} strokeWidth={2} />
            </Touchable>
            {notes.map((n) => (
              <TodoRow key={n.id} note={n} track={track} from={versions[track.id]?.find((v) => v.id === n.versionId)} />
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const isOlder = (n: Note, track: Track) => !!n.versionId && n.versionId !== track.currentVersion?.id;

/** `from`: the version it was made on, when that's an older one. */
function TodoRow({ note: made, track, from }: { note: Note; track: Track; from?: TrackVersion }) {
  const now = track.currentVersion;
  const move = (ms: number) => (from && now ? Math.round(mapTime(ms / 1000, from, now) * 1000) : ms);
  const note = { ...made, atMs: move(made.atMs), endMs: made.endMs != null ? move(made.endMs) : null };
  const older = isOlder(made, track);
  // Without knowing the older version, a bar number would be a guess.
  const grid = older && !from ? null : gridOf(now);
  const done = note.doneAt != null;
  const size = web ? 15 : 20;
  const time = grid
    ? barText(grid, note.atMs / 1000, note.endMs != null ? note.endMs / 1000 : null)
    : note.endMs != null ? `${formatDuration(note.atMs)}–${formatDuration(note.endMs)}` : formatDuration(note.atMs);
  const extra = [older ? 'older version' : null, note.authorName].filter(Boolean).join(' · ');
  return (
    <Touchable onPress={() => playAt(track, note)} onLongPress={() => openTrack(track)} style={styles.row}>
      <Touchable onPress={() => void useTodos.getState().setDone(made, !done)} haptics hitSlop={{ top: 5, bottom: 5, left: 14, right: 10 }} accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} style={{ marginTop: web ? 1 : 0 }}>
        <View style={[styles.check, { width: size, height: size, borderRadius: size / 2 }, done && { backgroundColor: colors.textFaint, borderColor: colors.textFaint }]}>
          {done ? <Check size={size - 7} color={colors.bg} strokeWidth={3} /> : null}
        </View>
      </Touchable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.body, done && { color: colors.textFaint, textDecorationLine: 'line-through' }]}>{note.body}</Text>
        {extra ? <Text style={styles.meta}>{extra}</Text> : null}
      </View>
      <Text style={styles.time}>{time}</Text>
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
  const on = player.queue[player.index];
  if (on?.trackId === track.id) {
    // An older version may be the one that's on.
    player.seek(on.version.id === track.currentVersion?.id ? at : mapTime(at, track.currentVersion, on.version));
    if (!player.playing && !player.buffering) player.toggle();
  } else if (track.currentVersion) {
    void player.playVersion(track.id, track.currentVersion, at);
  }
  openTrack(track);
}

const styles = StyleSheet.create({
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 10, paddingVertical: web ? 4 : 5 },
  groupTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: web ? 13 : 15, color: colors.text },
  row: { flexDirection: 'row', gap: web ? 10 : 12, paddingVertical: web ? 4 : 5, paddingLeft: web ? 7 : 4 },
  check: { borderWidth: 1.5, borderColor: TODO_COLOR, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: web ? 13 : 15, lineHeight: web ? 18 : 20, color: colors.text },
  meta: { fontSize: web ? 11 : 12.5, color: colors.textFaint, marginTop: 1 },
  time: { fontSize: web ? 11.5 : 13, lineHeight: web ? 18 : 20, color: colors.textFaint, fontVariant: ['tabular-nums'] },
});
