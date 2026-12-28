import { AudioLines } from 'lucide-react-native';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';
import { Button, Text } from '../primitives';

/** /editor in a phone's browser. The editor is made for a mouse and a keyboard; the phone's own comes later. */
export function OnComputer() {
  return (
    <View style={styles.page}>
      <View style={styles.icon}>
        <AudioLines size={30} color={colors.text} strokeWidth={1.8} />
      </View>
      <Text variant="title">The editor is on your computer</Text>
      <Text style={{ fontSize: 15, lineHeight: 21, color: colors.textDim, textAlign: 'center', maxWidth: 320 }}>
        It doesn’t fit a phone yet. Open Pocket on your Mac or PC to cut and arrange songs. What you add to Pocket from there shows up here.
      </Text>
      <View style={{ marginTop: 10 }}>
        <Button title="Go to your library" onPress={() => router.replace('/')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 28, paddingBottom: 80 },
  icon: { width: 68, height: 68, borderRadius: 20, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
});
