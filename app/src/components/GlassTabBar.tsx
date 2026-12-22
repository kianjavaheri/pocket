import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { router } from 'expo-router';
import { TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, interpolateColor, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { NativePocketTabBar, type NativeTabItem } from '../../modules/pocket-tab-bar';
import { pickAudio } from '@/lib/pick';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { bottomOffset, CHROME_GAP as GAP, CHROME_SIDE, NOW_PLAYING_H as PLAYER_H, TAB_BAR_H as BAR_H } from './bottomChrome';
import { Cover } from './Cover';
import { addSongs } from './localSongs';
import { haptic, Text } from './primitives';
import { useTrackSheet } from './TrackSheet';

const glass = isLiquidGlassAvailable();
const PILL_PAD = 4;
const SPRING = { damping: 23, stiffness: 320, mass: 0.75 };
const LENS_SPRING = { damping: 20, stiffness: 360 };

const TABS: { name: '(library)' | 'collections' | 'profile'; href: '/' | '/collections' | '/profile'; label: string; icon: SFSymbol; iconSelected: SFSymbol }[] = [
  { name: '(library)', href: '/', label: 'Library', icon: 'waveform', iconSelected: 'waveform' },
  { name: 'collections', href: '/collections', label: 'Collections', icon: 'square.stack', iconSelected: 'square.stack.fill' },
  { name: 'profile', href: '/profile', label: 'Profile', icon: 'person', iconSelected: 'person.fill' },
];

const NATIVE_TABS: NativeTabItem[] = TABS.map(({ label, icon, iconSelected }) => ({ label, icon, iconSelected }));

/** Native UIKit Liquid Glass surface (UIGlassEffect) on iOS 26+, solid fallback elsewhere. */
function Surface({ style, interactive, children, ...rest }: ViewProps & { interactive?: boolean }) {
  if (glass) {
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive={interactive} style={style} {...rest}>
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[style, styles.fallback]} {...rest}>
      {children}
    </View>
  );
}

/**
 * Floating bottom chrome using native UIKit Liquid Glass (UIGlassContainerEffect + UIGlassEffect):
 * a full-width glass tab pill paired with a detached "+" glass circle (PayPal-style proportions),
 * with drag-to-scrub selection and a now-playing capsule above when something's queued.
 */
export function GlassTabBar({ active }: { active: string }) {
  const insets = useSafeAreaInsets();
  const [pillW, setPillW] = useState(0);
  const index = Math.max(0, TABS.findIndex((t) => t.name === active));
  const itemW = pillW ? (pillW - PILL_PAD * 2) / TABS.length : 0;

  const didLayout = useRef(false);
  const x = useSharedValue(0);
  const dragging = useSharedValue(0);
  const itemWVal = useSharedValue(0);
  const activeIdxVal = useSharedValue(index);
  const hoverIdx = useSharedValue(index);
  const committed = useSharedValue(false);

  useEffect(() => {
    itemWVal.set(itemW);
    activeIdxVal.set(index);
    hoverIdx.set(index);
    if (!itemW) return;
    if (!didLayout.current) {
      didLayout.current = true;
      x.set(index * itemW);
    } else {
      x.set(withSpring(index * itemW, SPRING));
    }
  }, [index, itemW, itemWVal, activeIdxVal, hoverIdx, x]);

  const selectTab = (target: number) => {
    const tab = TABS[target];
    // Tapping the tab you're on goes back to its first page (e.g. from a collection to the list).
    // (dismissTo: navigate would stack a second Library on top of To-do.)
    if (!tab) return;
    if (tab.name === active) router.dismissTo(tab.href);
    else router.navigate(tab.href);
  };

  const handleAdd = async () => {
    haptic();
    const sources = await pickAudio(true);
    addSongs(sources, () => (active === '(library)' ? router.dismissTo('/') : router.navigate('/')));
  };

  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-24, 24],
    onActivate: (e) => {
      'worklet';
      const w = itemWVal.get();
      if (!w) return;
      committed.set(false);
      dragging.set(withSpring(1, LENS_SPRING));
      const maxX = (TABS.length - 1) * w;
      const raw = e.x - PILL_PAD - w / 2;
      const clamped = raw < 0 ? raw * 0.18 : raw > maxX ? maxX + (raw - maxX) * 0.18 : raw;
      x.set(withSpring(clamped, LENS_SPRING));
    },
    onUpdate: (e) => {
      'worklet';
      const w = itemWVal.get();
      if (!w) return;
      const maxX = (TABS.length - 1) * w;
      const raw = e.x - PILL_PAD - w / 2;
      const clamped = raw < 0 ? raw * 0.18 : raw > maxX ? maxX + (raw - maxX) * 0.18 : raw;
      x.set(clamped);
      const slot = Math.max(0, Math.min(TABS.length - 1, Math.round(raw / w)));
      if (slot !== hoverIdx.get()) {
        hoverIdx.set(slot);
        scheduleOnRN(haptic);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      const w = itemWVal.get();
      committed.set(true);
      dragging.set(withSpring(0, LENS_SPRING));
      if (!w) return;
      const target = Math.max(0, Math.min(TABS.length - 1, Math.round((e.x - PILL_PAD - w / 2) / w)));
      hoverIdx.set(target);
      x.set(withSpring(target * w, SPRING));
      scheduleOnRN(selectTab, target);
    },
    onFinalize: () => {
      'worklet';
      dragging.set(withSpring(0, LENS_SPRING));
      if (!committed.get()) {
        const w = itemWVal.get();
        if (w) x.set(withSpring(activeIdxVal.get() * w, SPRING));
      }
    },
  });

  const bubbleStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.get() },
      { scaleX: interpolate(dragging.get(), [0, 1], [1, 1.035]) },
      { scaleY: interpolate(dragging.get(), [0, 1], [1, 1.06]) },
    ],
    backgroundColor: interpolateColor(dragging.get(), [0, 1], ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.22)']),
    borderColor: interpolateColor(dragging.get(), [0, 1], ['rgba(255,255,255,0.12)', 'rgba(255,255,255,0.24)']),
  }));

  const rowBody = (
    <>
      <Surface style={styles.pill} interactive>
        <GestureDetector gesture={pan}>
          <View style={styles.pillInner} onLayout={(e) => setPillW(e.nativeEvent.layout.width)}>
            {itemW ? <Animated.View pointerEvents="none" style={[styles.bubble, { width: itemW }, bubbleStyle]} /> : null}
            {TABS.map((t) => (
              <TabTrigger key={t.name} name={t.name} href={t.href} asChild>
                <TabButton label={t.label} icon={t.icon} iconSelected={t.iconSelected} />
              </TabTrigger>
            ))}
          </View>
        </GestureDetector>
      </Surface>
      <Surface style={styles.circle} interactive>
        <Pressable accessibilityLabel="Add audio" onPress={handleAdd} style={styles.circleHit}>
          <SymbolView name="plus" size={24} tintColor={colors.text} weight="medium" />
        </Pressable>
      </Surface>
    </>
  );

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: bottomOffset(insets.bottom) }]}>
      <NowPlaying />
      {NativePocketTabBar ? (
        <NativePocketTabBar
          tabs={NATIVE_TABS}
          selectedIndex={index}
          onSelectTab={(e) => selectTab(e.nativeEvent.index)}
          onPressAdd={handleAdd}
          style={{ height: BAR_H }}
        />
      ) : glass ? (
        <GlassContainer spacing={GAP} style={styles.row}>
          {rowBody}
        </GlassContainer>
      ) : (
        <View style={styles.row}>{rowBody}</View>
      )}
    </View>
  );
}

function TabButton({ isFocused, label, icon, iconSelected, onPress, onLongPress }: TabTriggerSlotProps & { label: string; icon: SFSymbol; iconSelected: SFSymbol }) {
  const tint = isFocused ? colors.text : 'rgba(244,242,236,0.62)';
  return (
    <Pressable
      onLongPress={onLongPress}
      onPress={(e) => {
        if (!isFocused) haptic();
        onPress?.(e);
      }}
      accessibilityRole="tab"
      accessibilityState={{ selected: isFocused }}
      style={styles.tab}>
      <SymbolView name={isFocused ? iconSelected : icon} size={22} tintColor={tint} weight={isFocused ? 'semibold' : 'regular'} />
      <Text style={[styles.tabLabel, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

const SHEET_SPRING = { damping: 28, stiffness: 300, mass: 0.85 };

/** The bar rises from below the tab bar when playback starts, and sinks back when it's cleared. */
const PLAYER_RISE = PLAYER_H + GAP + 16;
const playerEnter = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateY: PLAYER_RISE }] },
    animations: {
      opacity: withTiming(1, { duration: 180 }),
      transform: [{ translateY: withSpring(0, { damping: 24, stiffness: 260, mass: 0.9 }) }],
    },
  };
};
const playerExit = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: {
      opacity: withTiming(0, { duration: 200 }),
      transform: [{ translateY: withTiming(PLAYER_RISE, { duration: 240 }) }],
    },
  };
};

/** Now-playing bar; tap or swipe up to pull the Track sheet up live with your finger. */
export function NowPlaying() {
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const progress = usePlayer((s) => (s.duration ? s.position / s.duration : 0));
  const versionNumber = usePlayer((s) => s.queue[s.index]?.version.versionNumber);
  const { toggle } = usePlayer.getState();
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

  const trackId = track?.id;
  const openTrack = () => {
    if (!trackId) return;
    if (sheet) sheet.open(trackId);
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

  if (!track) return null;

  return (
    <GestureDetector gesture={swipeUp}>
      <Animated.View entering={playerEnter} exiting={playerExit}>
        <Surface style={styles.player} interactive>
          <Pressable onPress={openTrack} style={styles.playerHit}>
            <Cover title={track.title} url={track.coverUrl} size={38} radius={9} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 14.5, color: colors.text }}>
                {track.title}
              </Text>
              {track.artist || track.versionCount > 1 ? (
                <Text numberOfLines={1} style={{ fontSize: 11.5, color: colors.textDim, marginTop: 1 }}>
                  {[track.artist, track.versionCount > 1 ? `Version ${versionNumber}` : null].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
            {buffering && !playing ? <ActivityIndicator size="small" color={colors.textDim} /> : null}
            <Pressable
              accessibilityLabel={playing ? 'Pause' : 'Play'}
              onPress={() => {
                haptic();
                toggle();
              }}
              hitSlop={10}
              style={styles.playerBtn}>
              <SymbolView name={playing ? 'pause.fill' : 'play.fill'} size={20} tintColor={colors.text} />
            </Pressable>
          </Pressable>
          <View pointerEvents="none" style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
          </View>
        </Surface>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: CHROME_SIDE, right: CHROME_SIDE, gap: GAP },
  row: { flexDirection: 'row', gap: GAP, alignItems: 'center' },
  pill: { flex: 1, height: BAR_H, borderRadius: BAR_H / 2, borderCurve: 'continuous' },
  pillInner: { flex: 1, flexDirection: 'row', padding: PILL_PAD },
  bubble: {
    position: 'absolute',
    top: PILL_PAD,
    left: PILL_PAD,
    bottom: PILL_PAD,
    borderRadius: (BAR_H - PILL_PAD * 2) / 2,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabLabel: { fontFamily: fonts.semibold, fontSize: 10.5 },
  circle: { width: BAR_H, height: BAR_H, borderRadius: BAR_H / 2, borderCurve: 'continuous' },
  circleHit: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  player: { height: PLAYER_H, borderRadius: 18, borderCurve: 'continuous' },
  // Equal space all round so cover, title and button sit dead centre; the progress line hugs the
  // bottom edge (kept clear of the rounded corners) and doesn't take part in the layout.
  playerHit: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 11 },
  playerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  progressTrack: { position: 'absolute', left: 18, right: 18, bottom: 0, height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.08)' },
  progressFill: { height: 2, borderRadius: 1, backgroundColor: colors.text },
  fallback: { overflow: 'hidden', backgroundColor: 'rgba(28,28,31,0.96)', borderWidth: StyleSheet.hairlineWidth, borderColor: '#34343A' },
});
