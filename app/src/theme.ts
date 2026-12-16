import { Platform } from 'react-native';

export { colors, tints, monogram, formatDuration } from '@shared/design';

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
