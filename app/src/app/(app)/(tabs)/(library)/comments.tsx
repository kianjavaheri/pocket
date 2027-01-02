import { type Note, type Track, type TrackVersion, versionTag } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { PageTitle } from '@/components/PageTitle';
import { Button, Field, Text, Touchable } from '@/components/primitives';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { Replies, reply, ReplyButton, sendReply } from '@/components/replies';
import { Face, hearNote, isOlder, pointer, SongStrip, stripStyles, useNoteVersions, whereText } from '@/components/SongStrip';
import { ago } from '@/lib/ago';
import { isPhoneBrowser } from '@/lib/device';
import { useComments } from '@/stores/comments';
import { useLibrary } from '@/stores/library';
import { colors, fonts } from '@/theme';

const web = Platform.OS === 'web';

interface Thread {
  note: Note;
  answers: Note[];
}

/** What people wrote on shared links, by song: who wrote it sits on the waveform where they wrote it. The song with the newest is on top. */
export default function CommentsScreen() {
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const { items, threads, loaded, seenAt } = useComments();
  const songs = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const pull = usePullToRefresh(() => useComments.getState().refresh());
  /** What was new when this was opened stays marked until you leave. */
  const [newSince, setNewSince] = useState(seenAt);

  useFocusEffect(
    useCallback(() => {
      setNewSince(useComments.getState().seenAt);
      void useComments.getState().refresh();
    }, []),
  );
  useFocusEffect(
    useCallback(() => {
      if (items.length) useComments.getState().markSeen();
    }, [items]),
  );

  const byId = new Map([...songs, ...stems].map((t) => [t.id, t]));
  const here = threads.filter((n) => byId.has(n.trackId));
  const ids = new Set(here.map((n) => n.id));
  const isAnswer = (n: Note) => !!n.parentId && ids.has(n.parentId);
  const isNew = (n: Note) => !!n.authorName && n.createdAt > newSince;
  const groups = new Map<string, { list: Thread[]; last: number }>();
  for (const note of here) {
    if (isAnswer(note)) continue;
    const answers = here.filter((x) => x.parentId === note.id).sort((a, b) => a.createdAt - b.createdAt);
    const g = groups.get(note.trackId) ?? { list: [], last: 0 };
    groups.set(note.trackId, { list: [...g.list, { note, answers }], last: Math.max(g.last, ...[note, ...answers].filter((n) => n.authorName).map((n) => n.createdAt)) });
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].last - a[1].last);
  const fresh = here.filter(isNew).length;
  const versionOf = useNoteVersions(here);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={web ? (isPhoneBrowser ? stripStyles.phonePage : stripStyles.page) : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
        refreshControl={web ? undefined : <RefreshControl {...pull} tintColor={colors.textDim} />}>
        <PageTitle title="Comments" count={fresh ? `${fresh} new` : undefined} back />
        {loaded && !ordered.length ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text variant="heading">No comments yet</Text>
            <Text variant="caption">What people write on the links you share shows up here.</Text>
          </View>
        ) : null}
        {ordered.map(([id, { list }], i) => (
          <Song key={id} first={!i} track={byId.get(id)!} threads={list} versionOf={versionOf} isNew={isNew} />
        ))}
      </ScrollView>
    </View>
  );
}

function Song({ track, threads, versionOf, isNew, first }: { track: Track; threads: Thread[]; versionOf: (n: Note) => TrackVersion | undefined; isNew: (n: Note) => boolean; first: boolean }) {
  const [lit, setLit] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const list = [...threads].sort((a, b) => Number(!!a.note.general) - Number(!!b.note.general) || a.note.atMs - b.note.atMs || a.note.createdAt - b.note.createdAt);
  const all = threads.flatMap((t) => [t.note, ...t.answers]).filter((n) => n.authorName);
  const fresh = all.filter(isNew).length;
  return (
    <SongStrip
      track={track}
      first={first}
      lit={lit}
      caption={
        <>
          {`${all.length} ${all.length === 1 ? 'comment' : 'comments'}`}
          {fresh ? <Text style={{ color: colors.on }}>{`  ·  ${fresh} new`}</Text> : null}
        </>
      }
      marks={list.filter(({ note }) => !note.general).map(({ note }) => ({ id: note.id, atMs: note.atMs, name: note.authorName ?? 'You' }))}>
      {list.map(({ note, answers }) => {
        const version = versionOf(note);
        return (
          <Comment
            key={note.id}
            note={note}
            answers={answers}
            // Until you've said something back.
            fresh={[note, ...answers].some(isNew) && !!(answers.at(-1) ?? note).authorName}
            where={whereText(note, version)}
            older={isOlder(note, track) ? `on ${version ? versionTag(version) : 'an older version'}` : null}
            answering={answering === note.id}
            onAnswer={(on) => setAnswering(on ? note.id : null)}
            onHear={() => hearNote(track, note, version)}
            onPoint={(on) => setLit(on ? note.id : null)}
          />
        );
      })}
    </SongStrip>
  );
}

function Comment({ note, answers, fresh, where, older, answering, onAnswer, onHear, onPoint }: { note: Note; answers: Note[]; fresh: boolean; where: string; older: string | null; answering: boolean; onAnswer: (on: boolean) => void; onHear: () => void; onPoint: (on: boolean) => void }) {
  const [hover, setHover] = useState(false);
  const point = (on: boolean) => () => {
    setHover(on);
    onPoint(on);
  };
  const { answered, setTodo } = useComments.getState();
  const todo = note.kind === 'todo';
  const name = note.authorName ?? 'You';
  const answer = async () => {
    // Where there's a keyboard to make room for, it's asked in a sheet.
    if (pointer) return onAnswer(true);
    const made = await reply(note);
    if (made) answered(made);
  };
  return (
    <Touchable onPress={onHear} onHoverIn={point(true)} onHoverOut={point(false)} hint="" accessibilityLabel={`${name}: ${note.body}. ${where ? 'Play from there' : 'Open the song'}`} style={[stripStyles.row, styles.row, hover && stripStyles.pointed]}>
      <Face name={name} size={web ? 28 : 32} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={styles.meta}>
          <Text style={styles.who}>{name}</Text>
          {'  ·  '}
          {where ? <Text style={[stripStyles.where, { fontSize: web ? 12 : 13.5 }]}>{where}</Text> : 'whole song'}
          {`  ·  ${[ago(note.createdAt), older].filter(Boolean).join('  ·  ')}`}
        </Text>
        <Text style={[stripStyles.body, styles.body]}>{note.body}</Text>
        {answers.length ? (
          <View style={{ marginBottom: 2 }}>
            <Replies notes={answers} indent={0} />
          </View>
        ) : null}
        {answering ? (
          <ReplyBox
            to={note}
            onDone={(made) => {
              if (made) answered(made);
              onAnswer(false);
            }}
          />
        ) : (
          <View style={styles.acts}>
            <ReplyButton onPress={() => void answer()} />
            <Touchable onPress={() => void setTodo(note, !todo)} haptics hitSlop={8} hint={todo ? 'Take it off the list' : ''} accessibilityLabel={todo ? 'On your to-do list. Take it off' : 'Make it a to-do'}>
              <Text style={[styles.act, todo && { color: colors.on }]}>{todo ? 'On your to-do list' : 'Make it a to-do'}</Text>
            </Touchable>
          </View>
        )}
      </View>
      {fresh ? <View accessibilityLabel="New" style={styles.dot} /> : null}
    </Touchable>
  );
}

/** Computer: right under what it answers. Enter sends, Escape or leaving it empty puts it away. */
function ReplyBox({ to, onDone }: { to: Note; onDone: (made: Note | null) => void }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const made = await sendReply(to, text);
    setSending(false);
    if (made) onDone(made);
  };
  return (
    <View onStartShouldSetResponder={() => true} {...({ onClick: (e: Event) => e.stopPropagation() } as object)} style={styles.box}>
      <Field
        autoFocus
        value={text}
        onChangeText={setText}
        onBlur={() => !text.trim() && onDone(null)}
        onKeyPress={(e) => {
          const key = e.nativeEvent as unknown as KeyboardEvent;
          if (key.key === 'Escape') onDone(null);
          else if (key.key === 'Enter' && !key.isComposing) void send();
        }}
        placeholder={`Reply to ${to.authorName ?? 'this'}`}
        accessibilityLabel="Reply"
        style={{ flex: 1 }}
      />
      <Button size="sm" title="Send" loading={sending} disabled={!text.trim()} onPress={() => void send()} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: 12, paddingVertical: web ? 9 : 10 },
  meta: { fontSize: web ? 12 : 13.5, color: colors.textDim },
  who: { fontFamily: fonts.semibold, color: colors.text },
  body: { marginTop: 1, marginBottom: 6, fontSize: web ? 14 : 15.5, lineHeight: web ? 20 : 22 },
  acts: { flexDirection: 'row', gap: 16 },
  act: { fontFamily: fonts.medium, fontSize: web ? 11.5 : 13, color: colors.textDim },
  box: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, marginBottom: 2 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.on, alignSelf: 'center' },
});
