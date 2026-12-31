import * as Haptics from 'expo-haptics';
import { createContext, type ReactNode, useContext, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  StyleSheet,
  Text as RNText,
  type TextProps,
  TextInput,
  type TextInputProps,
  View,
  type ViewStyle,
} from 'react-native';

import { create } from 'zustand';

import { nativePlayer } from '../../modules/pocket-player';
import { isPhoneBrowser } from '@/lib/device';
import { kv } from '@/lib/storage';
import { colors, fonts } from '@/theme';

const HAPTICS_KEY = 'pocket.haptics';
/** The little tick you feel on taps (iPhone). Can be turned off in Settings. */
export const useHaptics = create<{ on: boolean; set: (on: boolean) => void }>((set) => ({
  on: true,
  set: (on) => {
    set({ on });
    void kv.set(HAPTICS_KEY, on);
  },
}));
void kv.get<boolean>(HAPTICS_KEY).then((on) => {
  if (on === false) useHaptics.setState({ on });
});

export const haptic = () => {
  if (Platform.OS !== 'ios' || !useHaptics.getState().on) return;
  void (nativePlayer?.tick ? nativePlayer.tick() : Haptics.selectionAsync());
};

type Variant = 'title' | 'heading' | 'body' | 'label' | 'caption' | 'eyebrow';

const web = Platform.OS === 'web';

// Desktop runs ~2pt tighter than iOS, like native Mac vs. iPhone type sizes.
const variants: Record<Variant, object> = {
  title: { fontFamily: fonts.bold, fontSize: web ? 22 : 26, letterSpacing: -0.7, color: colors.text },
  heading: { fontFamily: fonts.semibold, fontSize: web ? 15 : 17, letterSpacing: -0.3, color: colors.text },
  body: { fontFamily: fonts.regular, fontSize: web ? 13 : 15, color: colors.text },
  label: { fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.text },
  caption: { fontFamily: fonts.regular, fontSize: web ? 12 : 13, color: colors.textDim },
  eyebrow: { fontFamily: fonts.semibold, fontSize: web ? 11 : 12, color: colors.textFaint },
};

export function Text({ variant = 'body', style, ...rest }: TextProps & { variant?: Variant }) {
  return <RNText {...rest} style={[variants[variant], style]} />;
}

/** On the color of a cover (the top of a song's page on a computer), pills and buttons are a shade of that. */
export const OnColor = createContext(false);
/** (On a phone the color is almost gone where they are.) */
export const SHADE = web && !isPhoneBrowser ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.1)';
/** The small tools and times by a waveform. On a cover's color the usual gray is hard to read. */
export const useToolInk = () => (useContext(OnColor) ? 'rgba(255,255,255,0.88)' : '#C9C7C1');

/** Pressable with a subtle opacity response and web hover. */
export function Touchable({
  style,
  children,
  haptics,
  hint,
  ...rest
}: PressableProps & { /** The tooltip on a computer, when it should say more than the label ('' for none). */ hint?: string; ref?: React.Ref<React.ComponentRef<typeof View>>; style?: StyleProp<ViewStyle>; haptics?: boolean }) {
  const tip = hint ?? rest.accessibilityLabel;
  return (
    <Pressable
      {...(web && tip ? ({ dataSet: { hint: tip } } as object) : null)}
      {...rest}
      onPress={(e) => {
        if (haptics) haptic();
        rest.onPress?.(e);
      }}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        Platform.OS === 'web' && ({ cursor: rest.disabled ? 'default' : 'pointer' } as ViewStyle),
        style,
        { opacity: rest.disabled ? 0.4 : pressed ? 0.55 : hovered ? 0.8 : 1 },
      ]}>
      {children}
    </Pressable>
  );
}

export function IconButton({
  children,
  onPress,
  onLongPress,
  instant,
  label,
  hint = label,
  size = web ? 28 : 40,
  active,
  hideTitle,
  plain,
}: {
  children: ReactNode;
  onPress: () => void;
  onLongPress?: () => void;
  /** Goes when the finger lands, not when it's lifted. For what can safely happen twice. */
  instant?: boolean;
  label: string;
  /** The tooltip, when it says more. */
  hint?: string;
  size?: number;
  active?: boolean;
  hideTitle?: boolean;
  /** Nothing appears behind it when it's pointed at; only the pointer changes. */
  plain?: boolean;
}) {
  return (
    <Pressable
      onPressIn={instant ? onPress : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityLabel={label}
      {...(web && !hideTitle ? ({ dataSet: { hint } } as object) : null)}
      hitSlop={web ? 2 : 8}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        { width: size, height: size, alignItems: 'center', justifyContent: 'center', borderRadius: web ? 6 : size / 2 },
        web && ({ cursor: plain ? 'pointer' : 'default' } as ViewStyle),
        web && !plain && (hovered || active) ? { backgroundColor: colors.surfaceHigh } : null,
        { opacity: pressed ? 0.6 : 1 },
      ]}>
      {children}
    </Pressable>
  );
}

export function Button({
  title,
  hint,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  icon,
  size = web ? 'sm' : 'md',
  pill = !web,
  autoFocus,
  joined,
}: {
  title: string;
  /** The tooltip on a computer. */
  hint?: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  size?: 'sm' | 'md';
  /** Fully rounded ends. Always so on the phone. */
  pill?: boolean;
  autoFocus?: boolean;
  /** Something goes on right behind it (SplitButton). */
  joined?: boolean;
}) {
  const onColor = useContext(OnColor);
  const bg = { primary: colors.accent, secondary: onColor ? SHADE : colors.surfaceHigh, danger: '#3A1E1C', ghost: 'transparent' }[variant];
  const fg = { primary: colors.accentText, secondary: colors.text, danger: colors.danger, ghost: colors.textDim }[variant];
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  // Only fields take autoFocus on the web; a button has to be focused by hand (so Enter presses it).
  useEffect(() => {
    if (autoFocus && web) ref.current?.focus();
  }, [autoFocus]);
  return (
    <Touchable onPress={onPress} hint={hint} disabled={disabled || loading} haptics ref={ref} style={[size === 'sm' ? styles.buttonSm : styles.button, size === 'sm' && pill && styles.pill, joined && { borderTopRightRadius: 0, borderBottomRightRadius: 0 }, { backgroundColor: bg }]}>
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.buttonInner}>
          {icon}
          <Text style={{ color: fg, fontFamily: onColor && variant === 'secondary' ? fonts.medium : fonts.semibold, fontSize: size === 'sm' ? 13 : 15 }}>{title}</Text>
        </View>
      )}
    </Touchable>
  );
}

/** Two in one: what it does, and at its end a small one for how. */
export function SplitButton({ side, ...main }: Omit<Parameters<typeof Button>[0], 'variant' | 'size' | 'pill' | 'joined'> & { side: { label: string; hint: string; icon: ReactNode; onPress: () => void } }) {
  const onColor = useContext(OnColor);
  return (
    <View style={{ flexDirection: 'row', gap: 1 }}>
      <Button {...main} variant="secondary" size="sm" pill={false} joined />
      <Touchable onPress={side.onPress} accessibilityLabel={side.label} hint={side.hint} style={[styles.buttonSm, { paddingHorizontal: 9, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, backgroundColor: onColor ? SHADE : colors.surfaceHigh }]}>
        {side.icon}
      </Touchable>
    </View>
  );
}

export function Field(props: TextInputProps & { ref?: React.Ref<React.ComponentRef<typeof TextInput>> }) {
  return (
    <TextInput
      placeholderTextColor={colors.textFaint}
      selectionColor={colors.accent}
      {...props}
      style={[styles.field, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object), props.style]}
    />
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
}

const styles = StyleSheet.create({
  button: { height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  buttonSm: { height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  pill: { borderRadius: 15, paddingHorizontal: 16 },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: {
    height: web ? 34 : 44,
    borderRadius: web ? 8 : 10,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: web ? 10 : 14,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: web ? 13 : 16,
  },
});
