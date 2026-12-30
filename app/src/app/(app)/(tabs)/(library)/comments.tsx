import { barText, gridOf } from '@shared/bars';
import type { Note, Track } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { Cover } from '@/components/Cover';
import { openSong, playAt } from '@/components/noteJump';
import { PageTitle } from '@/components/PageTitle';
import { Text, Touchable } from '@/components/primitives';
import { reply, ReplyButton } from '@/components/replies';
import { usePullToRefresh } from '@/components/pullToRefresh';
import { ago } from '@/lib/ago';
import { api } from '@/lib/api';
import { useComments } from '@/stores/comments';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';

const web = Platform.OS === 'web';

/** What people wrote on shared links, newest first. */
export default function CommentsScreen() {
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const { items, loaded, seenAt } = useComments();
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
  const here = items.filter((n) => byId.has(n.trackId));
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={web ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' } : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }}
        refreshControl={web ? undefined : <RefreshControl {...pull} tintColor={colors.textDim} />}>
        <PageTitle title="Comments" back />
        {loaded && !here.length ? (
          <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
            <Text variant="heading">No comments yet</Text>
            <Text variant="caption">What people write on the links you share shows up here.</Text>
          </View>
        ) : null}
        {here.map((n) => (
          <Row key={n.id} note={n} track={byId.get(n.trackId)!} fresh={n.createdAt > newSince} />
        ))}
      </ScrollView>
    </View>
  );
}

function Row({ note, track, fresh }: { note: Note; track: Track; fresh: boolean }) {
  const old = !!note.versionId && note.versionId !== track.currentVersion?.id;
  const grid = old ? null : gridOf(track.currentVersion);
  const at = note.general ? 'About the whole song' : grid ? barText(grid, note.atMs / 1000, note.endMs != null ? note.endMs / 1000 : null) : formatDuration(note.atMs);
  const open = async () => {
    if (note.general) return openSong(track);
    // On the version they heard.
    const version = old ? (await api.versions(track.id).catch(() => [])).find((v) => v.id === note.versionId) : undefined;
    if (!track.currentVersion) return ui.toast('This song has no file.');
    playAt(track, note, version ?? track.currentVersion);
  };
  return (
    <Touchable onPress={() => void open()} hint={note.general ? 'Open the song' : 'Play from here'} style={styles.row}>
      <Cover title={track.title} url={track.coverUrl} size={web ? 34 : 42} radius={6} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={styles.head}>
          <Text style={{ fontFamily: fonts.semibold, color: colors.text }}>{note.authorName}</Text>
          {` on ${track.title}`}
        </Text>
        <Text style={styles.body}>{note.body}</Text>
        <Text style={styles.meta}>{`${at} · ${ago(note.createdAt)}${old ? ' · on an older version' : ''}`}</Text>
        <ReplyButton onPress={() => void reply(note).then((made) => made && ui.toast('Reply sent'))} />
      </View>
      {fresh ? <View accessibilityLabel="New" style={styles.dot} /> : null}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, paddingVertical: web ? 9 : 10 },
  head: { fontSize: web ? 12.5 : 14, color: colors.textDim },
  body: { fontSize: web ? 13 : 15, lineHeight: web ? 18 : 20, color: colors.text },
  meta: { fontSize: web ? 11 : 12.5, color: colors.textFaint, fontVariant: ['tabular-nums'] },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.on, marginTop: 6 },
});
