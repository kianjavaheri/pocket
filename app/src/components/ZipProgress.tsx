// A zip that's being made: how far it is, and a way to stop it.
import { X } from 'lucide-react-native';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useZip } from '@/lib/zipSongs';
import { colors, fonts } from '@/theme';
import { IconButton, Text } from './primitives';

const web = Platform.OS === 'web';

export function ZipProgress() {
  const zip = useZip();
  const insets = useSafeAreaInsets();
  if (!zip) return null;
  return (
    <View pointerEvents="box-none" style={[styles.at, { top: insets.top + (web ? 54 : 8) }]}>
      <View accessibilityLiveRegion="polite" style={styles.card}>
        <View style={{ flex: 1, gap: 5 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14, color: colors.text }}>
            Making “{zip.name}.zip”
          </Text>
          <Text style={{ fontSize: web ? 11 : 12.5, color: colors.textDim, fontVariant: ['tabular-nums'] }}>
            {zip.total > 1 ? `${zip.done} of ${zip.total} songs` : 'Getting its files…'}
          </Text>
          {zip.total > 1 ? (
            <View style={styles.line}>
              <View style={{ height: 2, width: `${(zip.done / zip.total) * 100}%`, backgroundColor: colors.accent }} />
            </View>
          ) : null}
        </View>
        <IconButton label="Stop making the zip" size={web ? 26 : 36} onPress={zip.stop}>
          <X size={web ? 13 : 17} color={colors.textDim} />
        </IconButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  at: { position: 'absolute', left: 12, right: 12, alignItems: web ? 'flex-end' : 'center', zIndex: 40 },
  card: { width: '100%', maxWidth: web ? 270 : 380, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingLeft: 14, paddingRight: 8, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.surfaceHigh },
  line: { height: 2, borderRadius: 1, backgroundColor: colors.border, overflow: 'hidden', marginTop: 2 },
});
