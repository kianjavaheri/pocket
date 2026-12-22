import { router } from 'expo-router';
import { ChevronRight, X } from 'lucide-react-native';
import { Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIconPicker } from '@/components/AppIconPicker';
import { useBottomChrome } from '@/components/bottomChrome';
import { Avatar } from '@/components/Cover';
import { showActiveTab } from '@/components/desktop/tabs';
import { chooseUploadTo, UPLOAD_TO_LABELS } from '@/components/localSongs';
import { useSeekStyle } from '@/components/seekStyle';
import { useTabBarStyle } from '@/components/tabBarStyle';
import { Button, Divider, IconButton, Text, Touchable } from '@/components/primitives';
import { api, API_URL } from '@/lib/api';
import { askAboutExisting, chooseWatchFolder, clearWatchFolder, isDesktop, useWatcher } from '@/lib/desktop';
import { isLocalId } from '@/lib/localLibrary';
import { useOutbox } from '@/lib/outbox';
import { thisDevice, useUploadTo } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { type AutoDownload, useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';

const fmtBytes = (b: number) => (b > 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`);

const web = Platform.OS === 'web';

const AUTO_LABELS: Record<AutoDownload, string> = { new: 'New exports', all: 'Everything', off: 'Off' };

function chooseAutoDownload() {
  const { auto, setAutoDownload } = useDownloads.getState();
  const pick = (a: AutoDownload) => () => setAutoDownload(a);
  ui.actions({
    title: 'Download automatically',
    subtitle: 'New exports skips old files imported from a folder. Tracks you download yourself always stay.',
    actions: [
      { label: 'New exports', selected: auto === 'new', onPress: pick('new') },
      { label: 'Everything, including folder imports', selected: auto === 'all', onPress: pick('all') },
      { label: 'Off', selected: auto === 'off', onPress: pick('off') },
    ],
  });
}

export default function Profile() {
  const bottom = useBottomChrome();
  const insets = useSafeAreaInsets();
  const user = useAuth((s) => s.user);
  const tracks = useLibrary((s) => s.tracks);
  const dl = useDownloads();
  const watcher = useWatcher();
  const tabBar = useTabBarStyle();
  const seek = useSeekStyle();
  const uploadTo = useUploadTo((s) => s.to);
  const waiting = useOutbox((s) => s.waiting);
  const sum = (ts: typeof tracks) => ts.reduce((s, t) => s + (t.currentVersion?.sizeBytes ?? 0), 0);
  const here = tracks.filter((t) => isLocalId(t.id));
  const cloudBytes = sum(tracks) - sum(here);

  const rename = async () => {
    const name = await ui.prompt({ title: 'Display name', initial: user?.displayName, confirmLabel: 'Save' });
    if (!name) return;
    try {
      useAuth.getState().setUser(await api.updateMe(name));
    } catch {
      ui.toast('Could not update name.');
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[styles.content, { paddingTop: web ? 28 : insets.top + 6, paddingBottom: web ? 32 : bottom }]}>
      {web ? (
        <View style={styles.webHeader}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.text }}>Settings</Text>
          <IconButton label="Close settings (Esc)" onPress={showActiveTab}>
            <X size={16} color={colors.textDim} strokeWidth={2} />
          </IconButton>
        </View>
      ) : (
        <Text style={styles.title}>Profile</Text>
      )}

      <Touchable onPress={rename} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: web ? 0 : 14 }}>
        <Avatar name={user?.displayName ?? ''} size={web ? 44 : 52} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: web ? 17 : 19, letterSpacing: -0.4, color: colors.text }}>{user?.displayName}</Text>
          <Text variant="caption">{user?.email ?? (user?.hasApple ? 'Signed in with Apple' : '')}</Text>
        </View>
      </Touchable>

      <Group title="Library">
        <Row label="Tracks" value={String(tracks.length)} />
        <Divider />
        <Row label="Cloud storage" value={fmtBytes(cloudBytes)} />
        {waiting ? (
          <>
            <Divider />
            <Row label="Waiting to sync" value={`${waiting} ${waiting === 1 ? 'change' : 'changes'}`} />
          </>
        ) : null}
        {here.length ? (
          <>
            <Divider />
            <Row label={`Only on ${thisDevice}`} value={`${here.length} · ${fmtBytes(sum(here))}`} />
          </>
        ) : null}
        <Divider />
        <Touchable onPress={chooseUploadTo} accessibilityLabel="Choose where new songs go">
          <Row label="Add new songs to" value={UPLOAD_TO_LABELS[uploadTo]} />
        </Touchable>
        <Divider />
        <Touchable onPress={() => router.push('/deleted')} accessibilityLabel="Recently deleted songs">
          <Row label="Recently deleted" right={<ChevronRight size={16} color={colors.textFaint} strokeWidth={2} />} />
        </Touchable>
      </Group>

      {isDesktop ? (
        <Group title="Export folder">
          <Text variant="caption" style={{ lineHeight: 18, paddingVertical: 10 }}>
            Point this at the folder FL Studio renders to. Bounces upload automatically — re-render with the same name and it becomes a new version.
          </Text>
          {watcher.folder ? (
            <>
              <Row label={watcher.folder} value={watcher.active ? 'Watching' : watcher.error ? 'Error' : 'Paused'} />
              {watcher.error ? <Text style={{ color: colors.danger, fontSize: 12 }}>{watcher.error}</Text> : null}
              <Divider />
              <Touchable onPress={() => void askAboutExisting(true)} accessibilityLabel="Choose what to upload">
                <Row label="Upload" value={watcher.mode === 'all' ? 'Everything in the folder' : 'New exports only'} />
              </Touchable>
              <View style={{ flexDirection: 'row', gap: 8, paddingVertical: 10 }}>
                <Button title="Change folder" variant="secondary" onPress={() => void chooseWatchFolder()} />
                <Button title="Stop watching" variant="ghost" onPress={clearWatchFolder} />
              </View>
            </>
          ) : (
            <View style={{ flexDirection: 'row', paddingBottom: 10 }}>
              <Button title="Choose export folder" onPress={() => void chooseWatchFolder()} />
            </View>
          )}
        </Group>
      ) : null}

      {dl.supported ? (
        <Group title="On this device">
          <Touchable onPress={chooseAutoDownload} accessibilityLabel="Choose what downloads automatically">
            <Row label="Download automatically" value={AUTO_LABELS[dl.auto]} />
          </Touchable>
          <Divider />
          <Row label="Downloaded" value={`${Object.keys(dl.files).length} · ${fmtBytes(dl.bytesUsed)}`} />
          <Divider />
          <Touchable
            onPress={async () => {
              const ok = await ui.confirm({
                title: 'Remove all downloads?',
                message: 'Tracks stay in the cloud. Nothing downloads by itself until you turn that back on.',
                confirmLabel: 'Remove',
                destructive: true,
              });
              if (!ok) return;
              dl.removeAll();
            }}>
            <Row label="Remove all downloads" danger />
          </Touchable>

        </Group>
      ) : (
        <Group title="Get Pocket everywhere">
          <Text variant="caption" style={{ lineHeight: 18, paddingVertical: 10 }}>
            {isDesktop ? '' : 'Drag files onto this window to upload. '}Open Pocket on your iPhone to listen offline. Anything you drop here appears there instantly.
          </Text>
        </Group>
      )}

      <Group title="Appearance">
        {Platform.OS === 'ios' || isDesktop ? (
          <>
            <AppIconPicker />
            <Divider />
          </>
        ) : null}
        <Row
          label="Show waveform on songs"
          right={<Switch value={seek.style === 'waveform'} onValueChange={(on) => seek.set(on ? 'waveform' : 'line')} trackColor={{ true: '#34C759' }} {...(web ? ({ activeThumbColor: '#FFFFFF' } as object) : null)} style={{ alignSelf: 'center' }} />}
        />
        {Platform.OS === 'ios' ? (
          <>
            <Divider />
            <Row
              label="System tab bar (UIKit)"
              right={<Switch value={tabBar.style === 'native'} onValueChange={(on) => tabBar.set(on ? 'native' : 'glass')} trackColor={{ true: '#34C759' }} style={{ alignSelf: 'center' }} />}
            />
          </>
        ) : null}
      </Group>

      <Group title="About">
        <Row label="Server" value={API_URL.replace(/^https?:\/\//, '')} />
        <Divider />
        <Row label="Platform" value={isDesktop ? 'Desktop' : Platform.OS === 'web' ? 'Web' : 'iOS'} />
      </Group>

      <View style={{ marginTop: 28, flexDirection: 'row' }}>
        <Button
          title="Sign out"
          variant="secondary"
          onPress={async () => {
            const local = here.length
              ? `${here.length === 1 ? '1 song is' : `${here.length} songs are`} only on ${thisDevice}. ${here.length === 1 ? 'It stays' : 'They stay'} here and ${here.length === 1 ? 'comes' : 'come'} back when you sign in again.`
              : '';
            const edits = waiting ? `${waiting === 1 ? '1 change hasn’t' : `${waiting} changes haven’t`} synced yet. ${waiting === 1 ? 'It goes' : 'They go'} out when you sign in here again.` : '';
            const message = [local, edits].filter(Boolean).join(' ') || undefined;
            if (await ui.confirm({ title: 'Sign out?', message, confirmLabel: 'Sign out' })) {
              useDownloads.getState().clearAll();
              await useAuth.getState().signOut();
            }
          }}
        />
      </View>
    </ScrollView>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ marginTop: web ? 24 : 26 }}>
      <Text variant="eyebrow" style={{ marginBottom: 6, marginLeft: web ? 0 : 14 }}>
        {title}
      </Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function Row({ label, value, right, danger }: { label: string; value?: string; right?: React.ReactNode; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <Text numberOfLines={1} variant="body" style={{ flex: 1, color: danger ? colors.danger : colors.text }}>
        {label}
      </Text>
      {value ? <Text variant="caption" numberOfLines={1} style={{ maxWidth: '55%' }}>{value}</Text> : null}
      {right ? <View style={{ justifyContent: 'center' }}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: web ? 32 : 16, width: '100%', maxWidth: web ? 680 : undefined, alignSelf: 'center' },
  webHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, marginRight: -6 },
  title: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.8, color: colors.text, height: 44, lineHeight: 44 },
  card: { backgroundColor: colors.surface, borderRadius: web ? 10 : 12, paddingHorizontal: 14, borderWidth: web ? StyleSheet.hairlineWidth : 0, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: web ? 38 : 46, gap: 12 },
});
