import { FolderSync, Upload } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { importFiles } from '@/components/desktop/Sidebar';
import { Button, Text } from '@/components/primitives';
import { chooseWatchFolder, isDesktop, useWatcher } from '@/lib/desktop';
import { useLibrary } from '@/stores/library';
import { colors } from '@/theme';

/** Empty workspace (nothing selected). On narrow windows the sidebar covers this route. */
export default function Home() {
  const count = useLibrary((s) => s.tracks.length);
  const loaded = useLibrary((s) => s.loaded);
  const watching = useWatcher((s) => !!s.folder);
  if (!loaded) return null;

  return (
    <View style={styles.wrap}>
      <Animated.View style={[styles.box, { animationName: { from: { opacity: 0, transform: [{ translateY: 6 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } }, animationDuration: '260ms' }]}>
        <View style={styles.icon}>
          <Upload size={20} color={colors.textDim} strokeWidth={1.6} />
        </View>
        <Text variant="heading" style={{ marginTop: 6 }}>
          {count ? 'Select a track' : 'Drop your first bounce'}
        </Text>
        <Text variant="caption" style={{ textAlign: 'center', lineHeight: 18, maxWidth: 320 }}>
          {count
            ? 'Pick something from the sidebar, or drop new exports anywhere in this window.'
            : 'Drag WAV, MP3, AIFF or FLAC files into this window. Re-export with the same name and it’s saved as a new version.'}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Button title="Choose files…" variant={count ? 'secondary' : 'primary'} onPress={() => void importFiles()} />
          {isDesktop && !watching ? (
            <Button title="Watch export folder" variant="secondary" icon={<FolderSync size={13} color={colors.text} />} onPress={() => void chooseWatchFolder()} />
          ) : null}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  box: { alignItems: 'center', gap: 6 },
  icon: { width: 44, height: 44, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
});
