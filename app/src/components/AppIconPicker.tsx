import { useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';

import { type AppIcon, appIconSupported, currentAppIcon, setAppIcon } from '@/lib/appIcon';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Text, Touchable } from './primitives';

const OPTIONS: { name: AppIcon; label: string; image: number }[] = [
  { name: 'dark', label: 'Dark', image: require('../../assets/images/icon-dark.png') },
  { name: 'light', label: 'Light', image: require('../../assets/images/icon.png') },
];

const web = Platform.OS === 'web';
const SIZE = web ? 48 : 58;

/**
 * App icon choice: iOS Home Screen (iOS confirms with its own alert) or the desktop app's
 * Dock/taskbar icon. Dark, the default, matches the launch screen, so opening the app from the
 * Home Screen is one seamless black zoom.
 */
export function AppIconPicker() {
  const [current, setCurrent] = useState<AppIcon>(currentAppIcon);
  if (!appIconSupported) return null;

  const choose = async (name: AppIcon) => {
    if (name === current) return;
    const prev = current;
    setCurrent(name);
    try {
      await setAppIcon(name);
    } catch {
      setCurrent(prev);
      ui.toast('Could not change the app icon.');
    }
  };

  return (
    <View style={styles.wrap}>
      <Text variant="body" style={{ color: colors.text }}>
        {web ? 'App icon (Dock and taskbar)' : 'App icon'}
      </Text>
      <View style={styles.options}>
        {OPTIONS.map((o) => {
          const selected = o.name === current;
          return (
            <Touchable
              key={o.label}
              haptics
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${o.label} app icon`}
              onPress={() => void choose(o.name)}
              style={styles.option}>
              <View style={[styles.ring, selected && styles.ringOn]}>
                <Image source={o.image} style={styles.icon} />
              </View>
              <Text style={[styles.label, selected && styles.labelOn]}>{o.label}</Text>
            </Touchable>
          );
        })}
      </View>
    </View>
  );
}

const RING = 3;
const styles = StyleSheet.create({
  wrap: { paddingTop: 13, paddingBottom: 14, gap: 12 },
  options: { flexDirection: 'row', gap: 18 },
  option: { alignItems: 'center', gap: 7 },
  ring: {
    padding: RING,
    borderRadius: SIZE * 0.225 + RING + 2,
    borderCurve: 'continuous',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  ringOn: { borderColor: colors.text },
  // Same squircle proportion as the Home Screen mask.
  icon: { width: SIZE, height: SIZE, borderRadius: SIZE * 0.225, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)' },
  label: { fontSize: 12.5, color: colors.textDim },
  labelOn: { fontFamily: fonts.semibold, color: colors.text },
});
