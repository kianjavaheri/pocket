// A message on the phone: dark glass that comes down from the top. A swipe up (or a tap) puts it away.
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Glass } from './Glass';
import { Text, Touchable } from './primitives';

const IN = { damping: 24, stiffness: 300, mass: 0.8 };
const OUT = { duration: 190, easing: Easing.in(Easing.quad) };
/** Far enough up to be out of sight, whatever is above it. */
const AWAY = -180;

const putAway = () => useUi.setState({ toast: null });

/** `inSheet`: the song's sheet starts below the status bar already. */
export function PhoneToast({ inSheet }: { inSheet?: boolean }) {
  const toast = useUi((s) => s.toast);
  const insets = useSafeAreaInsets();
  // Still there while it goes. A new one while one is up takes its place, without coming down again.
  const [shown, setShown] = useState(toast);
  if (toast && toast !== shown) setShown(toast);
  const y = useSharedValue(AWAY);
  const up = !!toast;
  useEffect(() => {
    if (up) y.set(withSpring(0, IN));
    else
      y.set(
        withTiming(AWAY, OUT, (done) => {
          if (done) scheduleOnRN(setShown, null);
        }),
      );
  }, [up, y]);

  const pan = usePanGesture({
    activeOffsetY: [-6, 14],
    failOffsetX: [-24, 24],
    onUpdate: (e) => {
      'worklet';
      y.set(e.translationY < 0 ? e.translationY : e.translationY * 0.15);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY < -18 || e.velocityY < -300) scheduleOnRN(putAway);
      else y.set(withSpring(0, IN));
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  if (!shown) return null;

  const { action } = shown;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: (inSheet ? 0 : insets.top) + 8 }]}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.move, style]}>
          <Glass tint="rgba(8,8,10,0.6)" style={styles.glass}>
            <Touchable onPress={putAway} accessibilityRole="alert" accessibilityLabel={shown.message} style={[styles.words, action && { paddingRight: 12 }]}>
              <Text numberOfLines={3} style={[styles.message, !action && { textAlign: 'center' }]}>
                {shown.message}
              </Text>
            </Touchable>
            {action ? (
              <Touchable
                hitSlop={10}
                haptics
                onPress={() => {
                  putAway();
                  action.onPress();
                }}
                style={styles.action}>
                <Text style={styles.actionText}>{action.label}</Text>
              </Touchable>
            ) : null}
          </Glass>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 14, right: 14, alignItems: 'center', zIndex: 1100 },
  move: { maxWidth: 480 },
  glass: { flexDirection: 'row', alignItems: 'center', minHeight: 48, borderRadius: 24, borderCurve: 'continuous' },
  words: { flexShrink: 1, paddingHorizontal: 20, paddingVertical: 13 },
  message: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 20, color: colors.text },
  action: { flexShrink: 0, height: 34, marginRight: 7, paddingHorizontal: 15, borderRadius: 17, justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.15)' },
  actionText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.text },
});
