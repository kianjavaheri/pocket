import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { interpolate, type SharedValue, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MobileTrackView } from '@/app/(app)/track/[id]';
import { useCurrentTrack, useFollowPlayback } from '@/stores/player';
import { colors } from '@/theme';
import { SHEET_SPRING } from './sheetDismiss';

export interface TrackSheetApi {
  sheetY: SharedValue<number>;
  screenH: SharedValue<number>;
  isOpen: boolean;
  open(trackId: string): void;
  close(): void;
  startInteractiveOpen(trackId: string): void;
  finishInteractive(shouldOpen: boolean): void;
}

const TrackSheetContext = createContext<TrackSheetApi | null>(null);

// Imperative handle so non-context helpers (like deleteTrack in actions.tsx) can open/close cleanly.
let imperativeApi: { open(id: string): void; close(): void; trackId: () => string | null } | null = null;

export function openTrackSheet(id: string): boolean {
  if (!imperativeApi) return false;
  imperativeApi.open(id);
  return true;
}

export function closeTrackSheetIfOpen(id?: string): boolean {
  if (!imperativeApi) return false;
  if (id && imperativeApi.trackId() !== id) return false;
  imperativeApi.close();
  return true;
}

export function useTrackSheet() {
  return useContext(TrackSheetContext);
}

/**
 * Interactive full-screen Track sheet for iOS.
 * Pre-mounts the currently queued track offscreen so swiping up from the Now Playing bar
 * immediately pulls the real Track screen up 1:1 with your finger (no delay, no ceiling).
 */
export function TrackSheetProvider({ children }: { children: ReactNode }) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const currentTrack = useCurrentTrack();

  const [explicitId, setExplicitId] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const sheetY = useSharedValue(height);
  const screenH = useSharedValue(height);
  const isOpenRef = useRef(false);
  const trackId = explicitId ?? currentTrack?.id ?? null;
  const trackIdRef = useRef(trackId);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    trackIdRef.current = trackId;
  }, [trackId]);

  // The sheet keeps showing the playing track when Next/Previous (or the song ending) moves on.
  useFollowPlayback(trackId, (next) => setExplicitId((id) => (id ? next : id)));

  useEffect(() => {
    screenH.set(height);
    if (!isOpenRef.current) {
      sheetY.set(height);
    }
  }, [height, screenH, sheetY]);

  const open = useCallback(
    (id: string) => {
      setExplicitId(id);
      setIsOpen(true);
      setIsDragging(false);
      sheetY.set(withSpring(0, SHEET_SPRING));
    },
    [sheetY],
  );

  const close = useCallback(() => {
    setIsOpen(false);
    setIsDragging(false);
    sheetY.set(withSpring(screenH.get(), SHEET_SPRING));
  }, [sheetY, screenH]);

  const startInteractiveOpen = useCallback((id: string) => {
    setExplicitId(id);
    setIsDragging(true);
  }, []);

  const finishInteractive = useCallback((shouldOpen: boolean) => {
    setIsOpen(shouldOpen);
    setIsDragging(false);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    imperativeApi = { open, close, trackId: () => (isOpenRef.current ? trackIdRef.current : null) };
    return () => {
      imperativeApi = null;
    };
  }, [open, close]);

  const sheet = useMemo(() => ({ sheetY, screenH, onClosed: () => finishInteractive(false) }), [sheetY, screenH, finishInteractive]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(sheetY.get(), [screenH.get(), 0], [0, 0.72], 'clamp'),
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetY.get() }],
    borderTopLeftRadius: interpolate(sheetY.get(), [0, 24], [24, 28], 'clamp'),
    borderTopRightRadius: interpolate(sheetY.get(), [0, 24], [24, 28], 'clamp'),
  }));

  const api: TrackSheetApi = { sheetY, screenH, isOpen, open, close, startInteractiveOpen, finishInteractive };

  return (
    <TrackSheetContext.Provider value={api}>
      {children}
      {Platform.OS !== 'web' && trackId ? (
        <View pointerEvents={isOpen || isDragging ? 'box-none' : 'none'} style={styles.host}>
          <Animated.View pointerEvents="none" style={[styles.backdrop, backdropStyle]} />
          <Animated.View style={[styles.sheet, sheetStyle]}>
            <View style={{ flex: 1, paddingTop: Math.max(insets.top - 6, 10) }}>
              <MobileTrackView id={trackId} onClose={close} active={isOpen} sheet={sheet} />
            </View>
          </Animated.View>
        </View>
      ) : null}
    </TrackSheetContext.Provider>
  );
}

const styles = StyleSheet.create({
  host: { ...StyleSheet.absoluteFill, zIndex: 50 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  sheet: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: -60,
    paddingBottom: 60,
    backgroundColor: colors.bg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.08)',
  },
});
