import { useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';

import { type AppIcon as Variant, appIconSupported, currentAppIcon, setAppIcon } from '@/lib/appIcon';
import { isDesktop, isMacDesktop } from '@/lib/desktop';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Text, Touchable } from './primitives';

/** On Windows the icon is a circle, not a tile. */
const round = isDesktop && !isMacDesktop;
const OPTIONS: { name: Variant; label: string; image: number }[] = [
  { name: 'dark', label: 'Dark', image: round ? require('../../assets/images/icon-windows-dark.png') : require('../../assets/images/icon-dark.png') },
  { name: 'light', label: 'Light', image: round ? require('../../assets/images/icon-windows-light.png') : require('../../assets/images/icon.png') },
  { name: 'dark-mono', label: 'Dark mono', image: round ? require('../../assets/images/icon-windows-dark-mono.png') : require('../../assets/images/icon-dark-mono.png') },
  { name: 'light-mono', label: 'Light mono', image: round ? require('../../assets/images/icon-windows-light-mono.png') : require('../../assets/images/icon-mono.png') },
];

/** The one that's in use, as a picture. */
export function AppIcon({ size }: { size: number }) {
  const { image } = OPTIONS.find((o) => o.name === currentAppIcon())!;
  return <Image source={image} style={{ width: size, height: size, borderRadius: round ? size / 2 : size * 0.225 }} />;
}

const web = Platform.OS === 'web';
const SIZE = web ? 48 : 58;

/**
 * App icon choice: iOS Home Screen (iOS confirms with its own alert) or the desktop app's
 * Dock/taskbar icon. The launch screen is
 * black too, and the ball on it takes the color it has here (LaunchReveal). `bare`: only the icons, for a row that has its own label.
 */
export function AppIconPicker({ bare }: { bare?: boolean }) {
  const [current, setCurrent] = useState<Variant>(currentAppIcon);
  if (!appIconSupported) return null;

  const choose = async (name: Variant) => {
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

  const options = (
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
            <View style={[styles.ring, round && { borderRadius: SIZE }, selected && styles.ringOn]}>
              <Image source={o.image} style={round ? styles.disc : styles.icon} />
            </View>
            <Text style={[styles.label, selected && styles.labelOn]}>{o.label}</Text>
          </Touchable>
        );
      })}
    </View>
  );
  if (bare) return options;
  return (
    <View style={styles.wrap}>
      <Text variant="body" style={{ color: colors.text }}>
        App icon
      </Text>
      {options}
    </View>
  );
}

const RING = 3;
const styles = StyleSheet.create({
  wrap: { paddingTop: 13, paddingBottom: 14, gap: 12 },
  options: { flexDirection: 'row', gap: 10 },
  option: { alignItems: 'center', gap: 7, minWidth: 68 },
  ring: {
    padding: RING,
    borderRadius: SIZE * 0.225 + RING + 2,
    borderCurve: 'continuous',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  ringOn: { borderColor: colors.text },
  disc: { width: SIZE, height: SIZE },
  // Same squircle proportion as the Home Screen mask.
  icon: { width: SIZE, height: SIZE, borderRadius: SIZE * 0.225, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)' },
  label: { fontSize: 12.5, color: colors.textDim },
  labelOn: { fontFamily: fonts.semibold, color: colors.text },
});
