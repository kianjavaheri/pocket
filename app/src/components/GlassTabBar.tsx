import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, interpolateColor, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { NativePocketTabBar, type NativeTabItem } from '../../modules/pocket-tab-bar';
import { useCurrentTrack } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { bottomOffset, CHROME_GAP as GAP, CHROME_SIDE, LIVE_SIDE, NOW_PLAYING_H as PLAYER_H, TAB_BAR_H as BAR_H } from './bottomChrome';
import { LiveBar } from './LiveBar';
import { addAudio, goToTab, TABS } from './phoneTabs';
import { haptic, Text } from './primitives';
import { useLiveBar } from './TrackSheet';

const glass = isLiquidGlassAvailable();
const PILL_PAD = 4;
const SPRING = { damping: 23, stiffness: 320, mass: 0.75 };
const LENS_SPRING = { damping: 20, stiffness: 360 };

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

  const selectTab = (target: number) => goToTab(TABS[target]?.name ?? '');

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
        <Pressable accessibilityLabel="Add audio" onPress={() => void addAudio()} style={styles.circleHit}>
          <SymbolView name="plus" size={24} tintColor={colors.text} weight="medium" />
        </Pressable>
      </Surface>
    </>
  );

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: bottomOffset(insets.bottom) }]}>
      <View pointerEvents="box-none" style={{ marginHorizontal: LIVE_SIDE - CHROME_SIDE }}>
        <NowPlaying />
      </View>
      {NativePocketTabBar ? (
        <NativePocketTabBar
          tabs={NATIVE_TABS}
          selectedIndex={index}
          onSelectTab={(e) => selectTab(e.nativeEvent.index)}
          onPressAdd={() => void addAudio()}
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

/** The live bar; a tap or a swipe up pulls the Listen view up, live with your finger. */
export function NowPlaying() {
  const track = useCurrentTrack();
  const { open, swipeUp } = useLiveBar(track?.id);
  if (!track) return null;
  return (
    <GestureDetector gesture={swipeUp}>
      <Animated.View entering={playerEnter} exiting={playerExit}>
        <LiveBar onOpen={open} />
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
  fallback: { overflow: 'hidden', backgroundColor: 'rgba(28,28,31,0.96)', borderWidth: StyleSheet.hairlineWidth, borderColor: '#34343A' },
});
