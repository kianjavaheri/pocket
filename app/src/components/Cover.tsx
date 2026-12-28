import { Image } from 'expo-image';
import { View } from 'react-native';

import { colors, coverBg, fonts, monogram } from '@/theme';
import { Text } from './primitives';

/** Custom artwork if set, otherwise a monogram: first letter on a tinted tile. */
export function Cover({ title, url, size = 66, radius }: { title: string; url?: string | null; size?: number; radius?: number }) {
  const r = radius ?? Math.max(6, Math.round(size * 0.1));
  if (url) {
    return <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: r, backgroundColor: colors.surface }} contentFit="cover" transition={150} />;
  }
  const { letter, tint } = monogram(title);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: r,
        backgroundColor: coverBg(tint),
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: `${tint}1A`,
      }}>
      <Text style={{ color: tint, fontFamily: fonts.semibold, fontSize: size * 0.4, letterSpacing: -0.5, lineHeight: size * 0.5 }}>{letter}</Text>
    </View>
  );
}

export function Avatar({ name, size = 52, bg = '#000' }: { name: string; size?: number; bg?: string }) {
  const { letter } = monogram(name || 'P');
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: colors.textDim, fontFamily: fonts.semibold, fontSize: size * 0.38 }}>{letter}</Text>
    </View>
  );
}
