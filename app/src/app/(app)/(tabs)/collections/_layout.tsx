import { Stack } from 'expo-router';

import { colors } from '@/theme';

/** Each tab keeps its own stack, so pushed pages keep the tab bar and the mini player. */
export default function TabStack() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
