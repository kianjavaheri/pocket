import { type Note, type Track, TRACK_STATUSES, type TrackVersion, versionTag } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import { Check, Play } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { openSong } from '@/components/noteJump';
import { PageTitle } from '@/components/PageTitle';
import { Text, Touchable } from '@/components/primitives';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { hearNote, isOlder, NOTE_COLOR, pointer, SongStrip, stripStyles, useNoteVersions, whereText } from '@/components/SongStrip';
import { isPhoneBrowser } from '@/lib/device';
import { pointsOf, setPointDone, type TodoPoint } from '@/lib/points';
import { useLibrary } from '@/stores/library';
import { useTodos } from '@/stores/todos';
import { colors, fonts } from '@/theme';

const web = Platform.OS === 'web';

/** To-dos by song (most recently worked-on first), each at its place on the waveform. Finished ones stay in place, crossed out, for two weeks. */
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
      notes: g.notes.sort((a, b) => Number(!!a.general) - Number(!!b.general) || a.atMs - b.atMs),
      points: g.points,
      finished: !g.points.length && g.notes.every((n) => n.doneAt != null && n.doneAt < openedAt),
    }))
    .sort((a, b) => Number(a.finished) - Number(b.finished) || b.track.updatedAt - a.track.updatedAt);
  const versionOf = useNoteVersions(here);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={web ? (isPhoneBrowser ? stripStyles.phonePage : stripStyles.page) : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
        refreshControl={web ? undefined : <RefreshControl {...pull} tintColor={colors.textDim} />}>
        <PageTitle title="To-do" count={open || undefined} back />

        {loaded && !ordered.length ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text variant="heading">All clear</Text>
            <Text variant="caption">Notes and bullet points you mark as a to-do show up here.</Text>
          </View>
        ) : null}

        {ordered.map(({ track, notes, points }, i) => (
          <Song
            key={track.id}
            first={!i}
            track={track}
            notes={notes}
            points={points}
            versionOf={versionOf}
            onPoint={(p) => {
              setTicked((s) => new Set(s).add(p.key));
              void setPointDone(track, p, !p.done);
            }}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function Song({ track, notes, points, versionOf, first, onPoint }: { track: Track; notes: Note[]; points: TodoPoint[]; versionOf: (n: Note) => TrackVersion | undefined; first: boolean; onPoint: (p: TodoPoint) => void }) {
  const [lit, setLit] = useState<string | null>(null);
  const left = notes.filter((n) => n.doneAt == null).length + points.filter((p) => !p.done).length;
  const status = track.parentId || track.status === 'none' ? null : TRACK_STATUSES.find((s) => s.id === track.status)?.label;
  return (
    <SongStrip
      track={track}
      first={first}
      lit={lit}
      caption={[left ? `${left} left` : 'All done', status].filter(Boolean).join(' · ')}
      marks={notes.filter((n) => !n.general).map((n) => ({ id: n.id, atMs: n.atMs, done: n.doneAt != null }))}>
      {notes.map((n) => {
        const version = versionOf(n);
        const done = n.doneAt != null;
        return (
          <Row
            key={n.id}
            done={done}
            where={whereText(n, version)}
            text={n.body}
            extra={[n.authorName, isOlder(n, track) ? `on ${version ? versionTag(version) : 'an older version'}` : null].filter(Boolean).join(' · ')}
            onTick={() => void useTodos.getState().setDone(n, !done)}
            onPress={() => hearNote(track, n, version)}
            onLongPress={() => openSong(track)}
            onPoint={(on) => setLit(on ? n.id : null)}
          />
        );
      })}
      {points.map((p) => (
        <Row key={p.key} done={p.done} where="" text={p.text} onTick={() => onPoint(p)} onPress={() => openSong(track)} />
      ))}
    </SongStrip>
  );
}

/** `where` empty: about the whole song, which then opens. */
function Row({ done, where, text, extra, onTick, onPress, onLongPress, onPoint }: { done: boolean; where: string; text: string; extra?: string; onTick: () => void; onPress: () => void; onLongPress?: () => void; onPoint?: (on: boolean) => void }) {
  const [hover, setHover] = useState(false);
  const point = (on: boolean) => () => {
    setHover(on);
    onPoint?.(on);
  };
  return (
    <Touchable onPress={onPress} onLongPress={onLongPress} onHoverIn={point(true)} onHoverOut={point(false)} hint={where ? 'Play from here' : 'Open the song'} style={[stripStyles.row, styles.row, hover && stripStyles.pointed]}>
      <Tick done={done} onPress={onTick} />
      <Text style={[stripStyles.where, styles.where, !where && { color: colors.textFaint }, done && { color: colors.textFaint }]}>{where || 'song'}</Text>
      <Text style={[stripStyles.body, { flex: 1, minWidth: 0 }]}>
        <Text style={done && styles.done}>{text}</Text>
        {extra ? <Text style={{ color: colors.textFaint }}>{`  ·  ${extra}`}</Text> : null}
      </Text>
      {pointer && where ? (
        <View style={{ height: 19, justifyContent: 'center', opacity: hover ? 1 : 0 }}>
          <Play size={12} color={colors.textDim} fill={colors.textDim} />
        </View>
      ) : null}
    </Touchable>
  );
}

function Tick({ done, onPress }: { done: boolean; onPress: () => void }) {
  const size = web ? 16 : 20;
  return (
    <Touchable onPress={onPress} haptics hitSlop={{ top: 6, bottom: 6, left: 14, right: 8 }} accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} style={{ marginTop: web ? 1.5 : 0.5 }}>
      <View style={[styles.check, { width: size, height: size, borderRadius: size / 2 }, done && { backgroundColor: colors.textFaint, borderColor: colors.textFaint }]}>
        {done ? <Check size={size - 7} color={colors.bg} strokeWidth={3} /> : null}
      </View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  row: { gap: 12, paddingVertical: web ? 6 : 8 },
  where: { minWidth: web ? 58 : 64, lineHeight: web ? 19 : 21 },
  check: { borderWidth: 1.5, borderColor: NOTE_COLOR, alignItems: 'center', justifyContent: 'center' },
  done: { color: colors.textFaint, textDecorationLine: 'line-through', fontFamily: fonts.regular },
});
