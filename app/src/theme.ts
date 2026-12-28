import { Platform } from 'react-native';

import { colors as base, coverBg as coverOn } from '@shared/design';

export { tints, monogram, formatDuration } from '@shared/design';

/** Desktop and browser: a near-black sidebar beside a dark gray workspace. The phone has no sidebar and stays black. */
const desktop: Partial<Record<keyof typeof base, string>> = {
  bg: '#0D0D0F',
  panel: '#040405',
  surface: '#171719',
  surfaceHigh: '#202024',
  hover: '#151518',
  border: '#232327',
};
export const colors: Record<keyof typeof base, string> = Platform.OS === 'web' ? { ...base, ...desktop } : base;

/** Behind a cover's letter: as it looks in the song list, on every page. */
export const coverBg = (tint: string) => coverOn(tint, colors.bg);

/** Behind the song that's playing, in a list. */
export const playingBg = `${base.on}17`;

export const fonts = {
  regular: 'InterTight_400Regular',
  medium: 'InterTight_500Medium',
  semibold: 'InterTight_600SemiBold',
  bold: 'InterTight_700Bold',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Page gutter — matches the generous margins in the reference design. */
export const GUTTER = 24;

/** Max content width on large screens (web/desktop/iPad). */
export const MAX_WIDTH = 760;

export const isWeb = Platform.OS === 'web';
