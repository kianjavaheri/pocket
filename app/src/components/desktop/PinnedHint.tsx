// ⌘W on a pinned tab asks for it once more, like Chrome does.
import { Pin } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { modKey } from '@/lib/desktop';
import { colors, fonts } from '@/theme';
import { Text } from '../primitives';
import { useTabs } from './tabs';

export function PinnedHint() {
  const asked = useTabs((s) => s.closeAsked);
  if (!asked) return null;
  return (
    <View pointerEvents="none" role="status" style={styles.top}>
      <View style={styles.pill as object}>
        <Pin size={14} color={colors.accentText} strokeWidth={2.1} />
        <Text style={styles.text}>Press {modKey}W again to close the pinned tab</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: 54, left: 0, right: 0, zIndex: 900, alignItems: 'center' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    height: 38,
    paddingLeft: 15,
    paddingRight: 18,
    borderRadius: 19,
    backgroundColor: colors.text,
    boxShadow: '0 8px 28px rgba(0,0,0,0.5)',
    animationKeyframes: { from: { opacity: 0 } },
    animationDuration: '100ms',
  } as object,
  text: { fontFamily: fonts.medium, fontSize: 13, color: colors.accentText },
});
