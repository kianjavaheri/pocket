import { Stack } from 'expo-router';

import { TrackSheetProvider } from '@/components/TrackSheet';
import { colors } from '@/theme';

/** iPhone: tab bar underneath, track view rises interactively from the bottom bar. */
export default function AppLayout() {
  return (
    <TrackSheetProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="editor" />
        <Stack.Screen name="track/[id]" options={{ presentation: 'modal' }} />
      </Stack>
    </TrackSheetProvider>
  );
}
