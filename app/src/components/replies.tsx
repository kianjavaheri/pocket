// Answers to what people wrote on a shared link. They see them on the page the link opens.
import type { Note } from '@shared/types';
import { Platform, StyleSheet, View } from 'react-native';

import { ago } from '@/lib/ago';
import { api, ApiError } from '@/lib/api';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Text, Touchable } from './primitives';

const web = Platform.OS === 'web';

/** Asks what to say, and says it. Null: nothing after all, or it didn't work (that's been told). */
export async function reply(to: Note): Promise<Note | null> {
  const text = await ui.prompt({ title: to.authorName ? `Reply to ${to.authorName}` : 'Reply', placeholder: 'They see it on the page you shared', confirmLabel: 'Reply', multiline: true });
  return text?.trim() ? sendReply(to, text) : null;
}

export async function sendReply(to: Note, text: string): Promise<Note | null> {
  try {
    return await api.addNote({ trackId: to.trackId, versionId: to.versionId, atMs: to.atMs, endMs: to.endMs, kind: 'comment', body: text.trim(), parentId: to.parentId ?? to.id });
  } catch (e) {
    ui.toast(e instanceof ApiError ? e.message : 'Couldn’t send that.');
    return null;
  }
}

export function ReplyButton({ onPress }: { onPress: () => void }) {
  return (
    <Touchable onPress={onPress} hitSlop={8} accessibilityLabel="Reply" style={{ alignSelf: 'flex-start' }}>
      <Text style={styles.reply}>Reply</Text>
    </Touchable>
  );
}

/** Under a comment: what was said back, by you and by them. */
export function Replies({ notes, indent, onReply, onMenu }: { notes: Note[]; indent: number; /** Without it there's no button. */ onReply?: () => void; onMenu?: (n: Note) => void }) {
  if (!notes.length) return null;
  return (
    <View style={[styles.thread, { marginLeft: indent }]}>
      {notes.map((n) => {
        const said = (
          <>
            <Text style={styles.who}>
              <Text style={{ fontFamily: fonts.semibold, color: colors.textDim }}>{n.authorName ?? 'You'}</Text>
              {`  ${ago(n.createdAt)}`}
            </Text>
            <Text style={styles.body}>{n.body}</Text>
          </>
        );
        if (!onMenu) return <View key={n.id} style={{ gap: 1 }}>{said}</View>;
        return (
          <Touchable key={n.id} onLongPress={() => onMenu(n)} {...(web ? ({ onContextMenu: (e: Event) => (e.preventDefault(), onMenu(n)) } as object) : null)} style={{ gap: 1 }}>
            {said}
          </Touchable>
        );
      })}
      {onReply ? <ReplyButton onPress={onReply} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  thread: { gap: web ? 7 : 9, paddingLeft: 12, borderLeftWidth: 1.5, borderLeftColor: colors.border, marginTop: 2, marginBottom: web ? 8 : 10 },
  who: { fontSize: web ? 11 : 12.5, color: colors.textFaint },
  body: { fontSize: web ? 13 : 15, lineHeight: web ? 18 : 20, color: colors.text },
  reply: { fontFamily: fonts.medium, fontSize: web ? 11.5 : 13, color: colors.textDim },
});
