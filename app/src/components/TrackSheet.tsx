import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, type SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useCurrentTrack, useFollowPlayback } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { haptic } from './primitives';
import { SHEET_SPRING } from './sheetDismiss';
import { FLIGHT } from './SongFlight';
import { sheetTop, SongPages } from './SongPages';
import { followFinger } from './fingerDrag';
import type { SongView } from './ViewSwitch';

const web = Platform.OS === 'web';

export interface TrackSheetApi {
  sheetY: SharedValue<number>;
  screenH: SharedValue<number>;
  isOpen: boolean;
  /** Without a view: its details. */
  open(trackId: string, view?: SongView): void;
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
 * Interactive full-screen Track sheet for the phone, with two views of the song: Listen (what the live
 * bar opens) and Review (its page). In a phone's browser it only holds Listen: Review is a page there.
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

  const [view, setView] = useState<SongView>('listen');
  /** Between the two: 0 is Listen, 1 is Review (SongFlight.tsx). */
  const at = useSharedValue(0);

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
    (id: string, to: SongView = 'details') => {
      setExplicitId(id);
      setView(web ? 'listen' : to);
      at.set(!web && to === 'details' ? 1 : 0);
      setIsOpen(true);
      setIsDragging(false);
      sheetY.set(withSpring(0, SHEET_SPRING));
    },
    [sheetY, at],
  );

  const close = useCallback(() => {
    setIsOpen(false);
    setIsDragging(false);
    sheetY.set(withSpring(screenH.get(), SHEET_SPRING));
  }, [sheetY, screenH]);

  const startInteractiveOpen = useCallback((id: string) => {
    setExplicitId(id);
    setView('listen');
    at.set(0);
    setIsDragging(true);
  }, [at]);

  const finishInteractive = useCallback((shouldOpen: boolean) => {
    setIsOpen(shouldOpen);
    setIsDragging(false);
  }, []);

  // Once it's out of sight it waits as the live bar's view, ready to be pulled up.
  const away = !isOpen && !isDragging;
  useEffect(() => {
    if (!away) return;
    const later = setTimeout(() => {
      setView('listen');
      at.set(0);
    }, 500);
    return () => clearTimeout(later);
  }, [away, at]);

  // In a browser, going back (or anywhere else) goes to a page under this.
  const path = useUi((s) => s.path);
  useEffect(() => {
    if (web && isOpenRef.current) close();
  }, [path, close]);

  const switchTo = (to: SongView) => {
    if (web && to === 'details') {
      close();
      if (trackId) router.push(`/track/${trackId}`);
      return;
    }
    at.set(withTiming(to === 'details' ? 1 : 0, FLIGHT));
    setView(to);
  };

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
    // An edge while it's on the move; all the way up it would be a line across the top. (Rounded: a tiny number is written as
    // 2.5e-10, which isn't a color to Reanimated, and that closes the app.)
    borderColor: `rgba(255,255,255,${Math.round(interpolate(sheetY.get(), [0, 40], [0, 0.1], 'clamp') * 1000) / 1000})`,
    borderTopLeftRadius: interpolate(sheetY.get(), [0, 24], [24, 28], 'clamp'),
    borderTopRightRadius: interpolate(sheetY.get(), [0, 24], [24, 28], 'clamp'),
  }));

  const api: TrackSheetApi = { sheetY, screenH, isOpen, open, close, startInteractiveOpen, finishInteractive };

  return (
    <TrackSheetContext.Provider value={api}>
      {children}
      {trackId ? (
        <View pointerEvents={away ? 'none' : 'box-none'} aria-hidden={away} style={styles.host}>
          <Animated.View pointerEvents="none" style={[styles.backdrop, backdropStyle]} />
          <Animated.View style={[styles.sheet, sheetStyle]}>
            <View style={{ flex: 1, paddingTop: sheetTop(insets.top) }}>
              <SongPages id={trackId} view={view} at={at} open={isOpen} sheet={sheet} onClose={close} onView={switchTo} />
            </View>
          </Animated.View>
        </View>
      ) : null}
    </TrackSheetContext.Provider>
  );
}

/** The live bar at the bottom: a tap opens the song that's on to listen to, a swipe up pulls it up with the finger. */
export function useLiveBar(trackId: string | undefined) {
  const sheet = useTrackSheet();
  const fallbackY = useSharedValue(0);
  const fallbackH = useSharedValue(800);
  const sheetY = sheet?.sheetY ?? fallbackY;
  const screenH = sheet?.screenH ?? fallbackH;
  const hasSheet = !!sheet;
  // `dragging` is only true between a real swipe starting and ending. A plain tap also runs
  // onFinalize; without this guard that tap would "cancel" a drag that never happened and mark
  // the sheet closed while onPress opens it, leaving a visible sheet that ignores every touch.
  const dragging = useSharedValue(false);

  const openTrack = () => {
    if (!trackId) return;
    if (sheet) sheet.open(trackId, 'listen');
    else router.push(`/track/${trackId}`);
  };
  const onDragStart = () => {
    if (trackId && sheet) sheet.startInteractiveOpen(trackId);
  };
  const onDragEnd = (shouldOpen: boolean) => {
    if (sheet) sheet.finishInteractive(shouldOpen);
    else if (shouldOpen && trackId) router.push(`/track/${trackId}`);
  };

  const swipeUp = usePanGesture({
    activeOffsetY: [-6, 1000],
    failOffsetX: [-24, 24],
    onActivate: () => {
      'worklet';
      dragging.set(true);
      if (hasSheet) scheduleOnRN(onDragStart);
    },
    onUpdate: (e) => {
      'worklet';
      if (!hasSheet) return;
      const h = screenH.get();
      const raw = h + e.translationY;
      // Follow finger 1:1 across the entire screen; gentle rubber-band past the top.
      const y = raw < 0 ? raw * 0.15 : Math.min(h, raw);
      sheetY.set(y);
    },
    onDeactivate: (e) => {
      'worklet';
      dragging.set(false);
      if (!hasSheet) {
        if (e.translationY < -18 || e.velocityY < -420) scheduleOnRN(openTrack);
        return;
      }
      const h = screenH.get();
      const shouldOpen = sheetY.get() < h * 0.8 || e.velocityY < -450;
      sheetY.set(withSpring(shouldOpen ? 0 : h, { ...SHEET_SPRING, velocity: e.velocityY }));
      if (shouldOpen) scheduleOnRN(haptic);
      scheduleOnRN(onDragEnd, shouldOpen);
    },
    onFinalize: () => {
      'worklet';
      // A swipe that started but never got a proper end (e.g. cancelled by the system).
      if (hasSheet && dragging.get()) {
        dragging.set(false);
        sheetY.set(withSpring(screenH.get(), SHEET_SPRING));
        scheduleOnRN(onDragEnd, false);
      }
    },
  });

  /** The same in a browser. */
  const onPointerDown = (e: PointerEvent) =>
    followFinger(e, -1, {
      start: onDragStart,
      move: (dy) => sheetY.set(Math.min(screenH.get(), Math.max(0, screenH.get() + dy))),
      end: (dy, velocity, canceled) => {
        const h = screenH.get();
        const shouldOpen = !canceled && (-dy > h * 0.2 || velocity < -450);
        sheetY.set(withSpring(shouldOpen ? 0 : h, { ...SHEET_SPRING, velocity }));
        onDragEnd(shouldOpen);
      },
    });

  return { open: openTrack, swipeUp, onPointerDown };
}

const styles = StyleSheet.create({
  host: { ...StyleSheet.absoluteFill, zIndex: 50, overflow: web ? 'hidden' : 'visible' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  sheet: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: -60,
    paddingBottom: 60,
    backgroundColor: '#000',
    borderCurve: 'continuous',
    overflow: 'hidden',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
