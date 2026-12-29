import { barText, gridOf } from '@shared/bars';
import { type Note, type Track, type TrackVersion, versionTag } from '@shared/types';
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
import { pointsOf, setPointDone, type TodoPoint } from '@/lib/points';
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
  /** Points finished since then. */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  useFocusEffect(
    useCallback(() => {
      setOpenedAt(Date.now());
      setTicked(new Set());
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
  // Points from songs' general notes. One ticked here stays, crossed out, until you leave: then it's only in the song.
  const points = [...byId.values()].flatMap((t) => pointsOf(t).filter((p) => !p.done || ticked.has(p.key)));
  const open = here.filter((n) => n.doneAt == null).length + points.filter((p) => !p.done).length;

  const groups = new Map<string, { notes: Note[]; points: TodoPoint[] }>();
  const group = (id: string) => groups.get(id) ?? groups.set(id, { notes: [], points: [] }).get(id)!;
  for (const n of here) group(n.trackId).notes.push(n);
  for (const p of points) group(p.trackId).points.push(p);
  const ordered = [...groups.entries()]
    .map(([id, g]) => ({
      track: byId.get(id)!,
      notes: g.notes.sort((a, b) => a.atMs - b.atMs),
      points: g.points,
      finished: !g.points.length && g.notes.every((n) => n.doneAt != null && n.doneAt < openedAt),
    }))
    .sort((a, b) => Number(a.finished) - Number(b.finished) || b.track.updatedAt - a.track.updatedAt);

  // A to-do belongs to the version it was made on: older ones have to be looked up.
  const [versions, setVersions] = useState<Record<string, TrackVersion[]>>({});
  const need = ordered
    .filter(({ track, notes }) => notes.some((n) => isOlder(n, track) && !versions[track.id]?.some((v) => v.id === n.versionId)))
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
        <PageTitle title="To-do" count={open || undefined} back />

        {loaded && !ordered.length ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text variant="heading">All clear</Text>
            <Text variant="caption">Notes and bullet points you mark as a to-do show up here.</Text>
          </View>
        ) : null}

        {ordered.map(({ track, notes, points }) => (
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
            {points.map((p) => (
              <Touchable key={p.key} onPress={() => openTrack(track)} hint="Open the song" style={styles.row}>
                <Tick
                  done={p.done}
                  onPress={() => {
                    setTicked((s) => new Set(s).add(p.key));
                    void setPointDone(track, p, !p.done);
                  }}
                />
                <Text style={[styles.body, { flex: 1, minWidth: 0 }, p.done && styles.done]}>{p.text}</Text>
              </Touchable>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const isOlder = (n: Note, track: Track) => !!n.versionId && n.versionId !== track.currentVersion?.id;

/** `from`: the version it was made on, when that's an older one. */
function TodoRow({ note, track, from }: { note: Note; track: Track; from?: TrackVersion }) {
  const older = isOlder(note, track);
  const version = older ? from : track.currentVersion;
  const grid = gridOf(version);
  const done = note.doneAt != null;
  const time = grid
    ? barText(grid, note.atMs / 1000, note.endMs != null ? note.endMs / 1000 : null)
    : note.endMs != null ? `${formatDuration(note.atMs)}–${formatDuration(note.endMs)}` : formatDuration(note.atMs);
  const extra = [older ? `On ${from ? versionTag(from) : 'an older version'}` : null, note.authorName].filter(Boolean).join(' · ');
  return (
    <Touchable onPress={() => playAt(track, note, version ?? undefined)} onLongPress={() => openTrack(track)} hint="Play from here" style={styles.row}>
      <Tick done={done} onPress={() => void useTodos.getState().setDone(note, !done)} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.body, done && styles.done]}>{note.body}</Text>
        {extra ? <Text style={styles.meta}>{extra}</Text> : null}
      </View>
      <Text style={styles.time}>{time}</Text>
    </Touchable>
  );
}

function Tick({ done, onPress }: { done: boolean; onPress: () => void }) {
  const size = web ? 15 : 20;
  return (
    <Touchable onPress={onPress} haptics hitSlop={{ top: 5, bottom: 5, left: 14, right: 10 }} accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} style={{ marginTop: web ? 1 : 0 }}>
      <View style={[styles.check, { width: size, height: size, borderRadius: size / 2 }, done && { backgroundColor: colors.textFaint, borderColor: colors.textFaint }]}>
        {done ? <Check size={size - 7} color={colors.bg} strokeWidth={3} /> : null}
      </View>
    </Touchable>
  );
}

function openTrack(track: Track) {
  if (web || !openTrackSheet(track.id)) router.push(`/track/${track.id}`);
}

/** Jump to the note: play the version it's about from that spot, and open the song. */
function playAt(track: Track, note: Note, version = track.currentVersion) {
  const player = usePlayer.getState();
  const at = note.atMs / 1000;
  const on = player.queue[player.index];
  if (on?.trackId === track.id && on.version.id === version?.id) {
    player.seek(at);
    if (!player.playing && !player.buffering) player.toggle();
  } else if (version) {
    void player.playVersion(track.id, version, at);
  }
  openTrack(track);
}

const styles = StyleSheet.create({
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 10, paddingVertical: web ? 4 : 5 },
  groupTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: web ? 13 : 15, color: colors.text },
  row: { flexDirection: 'row', gap: web ? 10 : 12, paddingVertical: web ? 4 : 5, paddingLeft: web ? 7 : 4 },
  check: { borderWidth: 1.5, borderColor: TODO_COLOR, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: web ? 13 : 15, lineHeight: web ? 18 : 20, color: colors.text },
  done: { color: colors.textFaint, textDecorationLine: 'line-through' },
  meta: { fontSize: web ? 11 : 12.5, color: colors.textFaint, marginTop: 1 },
  time: { fontSize: web ? 11.5 : 13, lineHeight: web ? 18 : 20, color: colors.textFaint, fontVariant: ['tabular-nums'] },
});
