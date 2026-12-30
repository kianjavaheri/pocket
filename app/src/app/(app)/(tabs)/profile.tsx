import { router } from 'expo-router';
import { AudioLines, KeyRound, LogOut, MailCheck, MessageSquare, Pencil, Settings, Trash2, UserX } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openConfirmEmail, openDeleteAccount } from '@/components/AccountSheets';
import { useBottomChrome } from '@/components/bottomChrome';
import { Avatar } from '@/components/Cover';
import { openPassword, passwordLabel } from '@/components/PasswordSheet';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { askToSignOut, fmtBytes, renameMe, storageOf } from '@/components/settingsActions';
import { Group, LinkRow, Row } from '@/components/settingsRows';
import { useOutbox } from '@/lib/outbox';
import { thisDevice } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { newComments, useComments } from '@/stores/comments';
import { useLibrary } from '@/stores/library';
import { colors, fonts } from '@/theme';

const ic = { size: 18, color: colors.textDim, strokeWidth: 1.8 };
const openSettings = () => router.push('/settings');

/** The phone's Profile tab: you and your library. How the app behaves is in Settings: app/(app)/settings.tsx. */
export default function Profile() {
  const bottom = useBottomChrome();
  const insets = useSafeAreaInsets();
  const user = useAuth((s) => s.user);
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems.length);
  const collections = useLibrary((s) => s.collections.length);
  const waiting = useOutbox((s) => s.waiting);
  const storage = storageOf(tracks);
  const fresh = useComments(newComments);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: insets.top + 6, paddingBottom: bottom }}>
      <View style={styles.head}>
        <Text style={styles.title}>Profile</Text>
        <View style={{ marginRight: -10 }}>
          <IconButton label="Settings" size={44} onPress={openSettings}>
            <Settings size={21} color={colors.text} strokeWidth={1.8} />
          </IconButton>
        </View>
      </View>

      <Touchable onPress={renameMe} accessibilityLabel="Change your name" style={styles.me}>
        <Avatar name={user?.displayName ?? ''} size={76} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12 }}>
          <Text numberOfLines={1} style={styles.name}>
            {user?.displayName}
          </Text>
          <Pencil size={13} color={colors.textFaint} strokeWidth={1.8} />
        </View>
        <Text variant="caption">{user?.email ?? (user?.hasApple ? 'Signed in with Apple' : '')}</Text>
      </Touchable>

      <View style={styles.stats}>
        <Stat n={storage.tracks} label={storage.tracks === 1 ? 'Song' : 'Songs'} />
        <Stat n={stems} label={stems === 1 ? 'Stem' : 'Stems'} />
        <Stat n={collections} label={collections === 1 ? 'Collection' : 'Collections'} />
      </View>

      <Group title="Library">
        <Row label="Cloud storage" value={user?.storageLimit ? `${fmtBytes(storage.cloudBytes)} of ${fmtBytes(user.storageLimit).replace('.00', '')}` : fmtBytes(storage.cloudBytes)} />
        {storage.here ? <Row label={`Only on ${thisDevice}`} value={`${storage.here} · ${fmtBytes(storage.hereBytes)}`} /> : null}
        {waiting ? <Row label="Waiting to sync" value={`${waiting} ${waiting === 1 ? 'change' : 'changes'}`} /> : null}
        <LinkRow label="Editor" value="Beta" icon={<AudioLines {...ic} />} onPress={() => router.push('/editor')} />
        <LinkRow label="Comments on your links" value={fresh ? `${fresh} new` : undefined} icon={<MessageSquare {...ic} />} onPress={() => router.push('/comments')} />
        <LinkRow label="Recently deleted" icon={<Trash2 {...ic} />} onPress={() => router.push('/deleted')} />
      </Group>

      <Group>
        {user?.confirmEmail ? <Row label="Confirm your email" icon={<MailCheck {...ic} />} onPress={openConfirmEmail} /> : null}
        <Row label={passwordLabel(user?.hasPassword)} icon={<KeyRound {...ic} />} onPress={openPassword} />
        <LinkRow label="Settings" icon={<Settings {...ic} />} onPress={openSettings} />
      </Group>

      <Group>
        <Row danger label="Sign out" icon={<LogOut {...ic} color={colors.danger} />} onPress={() => void askToSignOut()} />
        <Row danger label="Delete account" icon={<UserX {...ic} color={colors.danger} />} onPress={openDeleteAccount} />
      </Group>
    </ScrollView>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statN}>{n}</Text>
      <Text variant="caption" style={{ fontSize: 12.5 }}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 48 },
  title: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.8, color: colors.text },
  me: { alignItems: 'center', marginTop: 10 },
  name: { fontFamily: fonts.semibold, fontSize: 21, letterSpacing: -0.5, color: colors.text, flexShrink: 1 },
  stats: { flexDirection: 'row', gap: 8, marginTop: 20 },
  stat: { flex: 1, alignItems: 'center', gap: 1, paddingVertical: 12, borderRadius: 16, borderCurve: 'continuous', backgroundColor: colors.surface },
  statN: { fontFamily: fonts.bold, fontSize: 20, letterSpacing: -0.5, color: colors.text, fontVariant: ['tabular-nums'] },
});
