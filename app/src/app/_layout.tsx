import {
  InterTight_400Regular,
  InterTight_500Medium,
  InterTight_600SemiBold,
  InterTight_700Bold,
  useFonts,
} from '@expo-google-fonts/inter-tight';
import { DarkTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { LaunchReveal } from '@/components/LaunchReveal';
import { DropZone } from '@/components/DropZone';
import { DialogHost, Toast } from '@/components/Sheet';
import { ZipProgress } from '@/components/ZipProgress';
import { endBackup, startBackup } from '@/lib/backup';
import { isDesktop } from '@/lib/desktop';
import { startWatcher, stopWatcher } from '@/lib/exportWatcher';
import { startFolderSongs, stopFolderSongs } from '@/lib/folderSongs';
import { startLive, stopLive } from '@/lib/live';
import { runPendingAction } from '@/lib/remoteActions';
import { guardUpdates } from '@/lib/uiGuard';
import { startWidgetSync } from '@/lib/widget';
import { backfillLibrary } from '@/lib/waveforms';
import { useAuth } from '@/stores/auth';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import '@/stores/connect';
import '@/stores/ownName';
import '@/stores/resume';
import { useTrash } from '@/stores/trash';
import { useUi } from '@/stores/ui';
import { useUploads } from '@/stores/uploads';
import { colors } from '@/theme';

void SplashScreen.preventAutoHideAsync();
// Reanimated has been loaded by the imports above.
guardUpdates();

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.bg, card: colors.bg, text: colors.text, border: colors.border, primary: colors.accent },
};

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ InterTight_400Regular, InterTight_500Medium, InterTight_600SemiBold, InterTight_700Bold });
  const status = useAuth((s) => s.status);
  const userId = useAuth((s) => s.user?.id);

  useEffect(() => {
    void useAuth.getState().init();
    void useDownloads.getState().init();
  }, []);

  // Load (cached, then fresh) library whenever the signed-in user changes.
  useEffect(() => {
    if (status === 'signedIn' && userId) {
      void useLibrary.getState().load(userId).then(() => useUploads.getState().resume());
      startLive();
      if (isDesktop) {
        void startWatcher(userId);
        startFolderSongs(userId);
        startBackup(userId);
      }
      runPendingAction();
      return startWidgetSync();
    }
    if (status === 'signedOut') {
      stopLive();
      stopFolderSongs();
      endBackup();
      stopWatcher();
      useUploads.getState().reset();
      usePlayer.getState().stop();
      useLibrary.getState().reset();
      useTrash.getState().reset();
    }
  }, [status, userId]);

  // Keep offline files in step with the library, and refresh when returning to the app.
  useEffect(() => {
    const unsub = useLibrary.subscribe((s, prev) => {
      if (s.lastSync !== prev.lastSync) {
        useDownloads.setState({ failed: {} });
        useDownloads.getState().sync();
        void backfillLibrary();
      }
    });
    // A finished download can be analyzed on the phone.
    const unsubDl = useDownloads.subscribe((s, prev) => {
      if (s.files !== prev.files) void backfillLibrary();
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && useAuth.getState().status === 'signedIn') {
        void useLibrary.getState().refresh();
        void useUploads.getState().resume();
        runPendingAction();
      }
    });
    return () => {
      unsub();
      unsubDl();
      sub.remove();
    };
  }, []);

  if (!fontsLoaded || status === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  const signedIn = status === 'signedIn';

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="light" />
      <PathMirror />
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: Platform.OS === 'web' ? 'none' : 'default' }}>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(app)" />
          </Stack.Protected>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="sign-in" />
          </Stack.Protected>
        </Stack>
        <DropZone />
        <DialogHost />
        <ZipProgress />
        <Toast />
        {/* Hides the native splash once it's drawn an identical copy, then plays the launch reveal. */}
        <LaunchReveal />
      </GestureHandlerRootView>
    </ThemeProvider>
  );
}

/** Lets non-component code (e.g. "delete track" in a menu) know which screen is showing. */
function PathMirror() {
  const path = usePathname();
  useEffect(() => useUi.setState({ path }), [path]);
  return null;
}
