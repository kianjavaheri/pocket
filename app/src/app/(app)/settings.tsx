import Constants from 'expo-constants';
import { useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIconPicker } from '@/components/AppIconPicker';
import { UPLOAD_TO_LABELS } from '@/components/localSongs';
import { PageTitle } from '@/components/PageTitle';
import { useHaptics } from '@/components/primitives';
import { useSeekStyle } from '@/components/seekStyle';
import { fmtBytes, REPEAT_OPTIONS } from '@/components/settingsActions';
import { ChoiceRow, Group, Row, SwitchRow } from '@/components/settingsRows';
import { useTabBarStyle } from '@/components/tabBarStyle';
import { setSpelling, useSpelling } from '@/components/tempoKeyFilter';
import { API_URL } from '@/lib/api';
import { clearStreamCache, streamCacheBytes } from '@/lib/engine';
import { inMenu, SORT_LABEL, sortChoices, useSort } from '@/lib/libraryView';
import { thisDevice, useUploadTo } from '@/lib/uploadTo';
import { useDownloads } from '@/stores/downloads';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';

async function removeDownloads() {
  const ok = await ui.confirm({
    title: 'Remove all downloads?',
    message: 'Tracks stay in the cloud. Nothing downloads by itself until you turn that back on.',
    confirmLabel: 'Remove',
    destructive: true,
  });
  if (ok) useDownloads.getState().removeAll();
}

/** The phone's settings, opened from Profile. On desktop they're a window: components/desktop/SettingsWindow.tsx. */
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const repeat = usePlayer((s) => s.repeat);
  const stay = usePlayer((s) => s.stayOnTrack);
  const seek = useSeekStyle();
  const sort = useSort();
  const spelling = useSpelling((s) => s.spelling);
  const upload = useUploadTo();
  const dl = useDownloads();
  const haptics = useHaptics();
  const tabBar = useTabBarStyle();
  const [cache, setCache] = useState(streamCacheBytes);
  const ios = Platform.OS === 'ios';
  const count = Object.keys(dl.files).length;

  const clearCache = () => {
    const p = usePlayer.getState();
    clearStreamCache(p.queue[p.index]?.version.id);
    setCache(streamCacheBytes());
    ui.toast('Cleared');
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: insets.top + 6, paddingBottom: insets.bottom + 32 }}>
      <PageTitle title="Settings" back />

      <View style={{ marginTop: -14 }}>
        <Group title="Playback">
          <ChoiceRow
            label="When a song ends"
            value={stay ? 'stay' : 'next'}
            options={[
              { id: 'next', label: 'Play the next one' },
              { id: 'stay', label: 'Stay on that song' },
            ]}
            onChange={(id) => (id === 'stay') !== stay && usePlayer.getState().toggleStayOnTrack()}
          />
          <ChoiceRow label="Repeat" value={repeat} options={REPEAT_OPTIONS} onChange={usePlayer.getState().setRepeat} />
          <SwitchRow label="Show waveform on songs" on={seek.style === 'waveform'} onChange={(on) => seek.set(on ? 'waveform' : 'line')} />
        </Group>
      </View>

      <Group title="Library">
        <ChoiceRow label="Sort by" value={inMenu(sort.sort)} options={sortChoices(sort.sort).map((id) => ({ id, label: SORT_LABEL[id] }))} onChange={sort.set} />
        <ChoiceRow
          label="Add new songs to"
          hint={`Songs kept only on ${thisDevice} don’t play on your other devices and can’t be shared.`}
          value={upload.to}
          options={(['cloud', 'device', 'ask'] as const).map((id) => ({ id, label: UPLOAD_TO_LABELS[id] }))}
          onChange={upload.set}
        />
        <ChoiceRow
          label="Black keys in the key filter"
          value={spelling}
          options={[
            { id: 'sharps', label: 'Sharps (C#, F#)', short: 'Sharps' },
            { id: 'flats', label: 'Flats (Db, Gb)', short: 'Flats' },
          ]}
          onChange={setSpelling}
        />
      </Group>

      {dl.supported ? (
        <Group title="Storage" note="Songs you stream are kept for a while so they start right away the next time. Clearing them doesn’t touch your downloads.">
          <ChoiceRow
            label="Download automatically"
            hint="New exports skips old files imported from a folder. Tracks you download yourself always stay."
            value={dl.auto}
            options={[
              { id: 'new', label: 'New exports' },
              { id: 'all', label: 'Everything, including folder imports', short: 'Everything' },
              { id: 'off', label: 'Off' },
            ]}
            onChange={dl.setAutoDownload}
          />
          <Row label="Downloaded" value={`${count} · ${fmtBytes(dl.bytesUsed)}`} />
          {count ? <Row label="Remove all downloads" danger onPress={() => void removeDownloads()} /> : null}
          <Row label="Clear streamed songs" value={fmtBytes(cache)} onPress={clearCache} />
        </Group>
      ) : null}

      <Group title="Look and feel">
        <AppIconPicker />
        {ios ? <SwitchRow label="Vibrate on taps" on={haptics.on} onChange={haptics.set} /> : null}
        {ios ? <SwitchRow label="New navigation bar" on={tabBar.style === 'simple'} onChange={(on) => tabBar.set(on ? 'simple' : 'glass')} /> : null}
        {ios && tabBar.style !== 'simple' ? <SwitchRow label="Use the iPhone’s own tab bar" on={tabBar.style === 'native'} onChange={(on) => tabBar.set(on ? 'native' : 'glass')} /> : null}
      </Group>

      <Group title="About">
        <Row label="Version" value={Constants.expoConfig?.version ?? ''} />
        <Row label="Server" value={API_URL.replace(/^https?:\/\//, '')} />
      </Group>
    </ScrollView>
  );
}
