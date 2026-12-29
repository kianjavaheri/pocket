import { Check, ChevronRight } from "lucide-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  useWindowDimensions,
  View,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { type Dialog, type PromptToggle, type SheetAction, setPresented, ui, useDialogHost, useUi } from "@/stores/ui";
import { colors, fonts, MAX_WIDTH } from "@/theme";
import { Button, Field, Text, Touchable } from "./primitives";
import { SheetSwipe, useSheetDismiss } from "./sheetDismiss";
import { SheetScroll } from "./SheetScroll";

const OPEN = { duration: 320, easing: Easing.out(Easing.cubic) };
const CLOSE = { duration: 220, easing: Easing.in(Easing.cubic) };
/** Swiped away: it goes on as fast as the finger went. */
const THROWN = { duration: 200, easing: Easing.out(Easing.quad) };
/**
 * How the iPhone's keyboard moves, measured from a screen recording: a spring that starts fast and settles
 * without swinging. The sheet has to move the same way, or the keyboard slides over it on the way up and
 * leaves it hanging on the way down.
 */
const SPEED = 25 * 0.38;
const settle = (x: number) => {
  "worklet";
  return 1 - (1 + x) * Math.exp(-x);
};
const KEYBOARD = {
  duration: 380,
  easing: (t: number) => {
    "worklet";
    return settle(t * SPEED) / settle(SPEED);
  },
};

/** Height of a row in an action menu, and of the buttons above the rows. */
const ACTION_H = 46;
const QUICK_H = 78;

let nextKey = 0;
const keys = new WeakMap<Dialog, number>();
const keyOf = (d: Dialog) => {
  if (!keys.has(d)) keys.set(d, ++nextKey);
  return keys.get(d)!;
};

/**
 * Renders whichever dialog is active (action menu, prompt, confirm, or custom content) as a bottom
 * sheet that slides up, and closes by tapping outside or dragging it down.
 *
 * `inline` draws it as an overlay inside the current screen instead of an RN <Modal>. Screens that
 * are themselves native sheets (the track view) must use it: iOS won't reliably present a modal
 * view controller on top of a react-native-screens sheet.
 */
export function DialogHost({
  scope = "root",
  inline,
}: {
  scope?: string;
  inline?: boolean;
}) {
  const active = useDialogHost(scope);
  const dialog = useUi((s) => (active ? s.dialog : null));
  const close = useUi((s) => s.close);
  // Keep showing the last dialog while it animates out.
  const [shown, setShown] = useState<Dialog | null>(dialog);
  if (dialog && dialog !== shown) setShown(dialog);

  const modalUp = !inline && !!shown;
  useEffect(() => {
    if (modalUp) setPresented(true);
  }, [modalUp]);
  useEffect(() => () => setPresented(false), []);

  const body = shown ? (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <BottomSheet
        key={keyOf(shown)}
        dialog={shown}
        closing={!dialog}
        close={close}
        onClosed={() => setShown(null)}
      />
      {/* This window covers the app's own toast. */}
      {inline ? null : <ToastView />}
    </GestureHandlerRootView>
  ) : null;

  if (inline) {
    return body ? (
      <View style={[StyleSheet.absoluteFill, { zIndex: 100 }]}>{body}</View>
    ) : null;
  }
  return (
    <Modal
      visible={!!shown}
      transparent
      animationType="none"
      onRequestClose={close}
      onDismiss={() => setPresented(false)}
      statusBarTranslucent
    >
      {body}
    </Modal>
  );
}

function BottomSheet({
  dialog,
  closing,
  close,
  onClosed,
}: {
  dialog: Dialog;
  closing: boolean;
  close: () => void;
  onClosed: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { height: screenH } = useWindowDimensions();
  const [sheetH, setSheetH] = useState(0);
  const offset = useSharedValue(screenH); // how far down the sheet is pushed
  const keyboard = useSharedValue(0);
  /** A long text with unsaved changes: a stray tap or swipe hides the keyboard, only Cancel drops it. */
  const [unsaved, setUnsaved] = useState(false);
  const travel = sheetH || screenH;
  /** What the sheet can use: the whole screen, or what the screen it's inside of has. */
  const [spaceH, setSpaceH] = useState(screenH);
  /** Going up with the keyboard stops here: the title stays on screen and the rest goes behind the keyboard. */
  const room = Math.max(0, spaceH - sheetH - Math.max(8, insets.top + 8 - (screenH - spaceH)));
  const padBottom = Math.max(insets.bottom, 16) + 8;

  // Some are swiped away from anywhere on them.
  const whole = dialog.kind === "custom" && !!dialog.swipe;
  const thrown = useRef(false);
  const far = useSharedValue(screenH);
  useEffect(() => {
    far.set(travel);
  }, [far, travel]);
  const swipe = useSheetDismiss(
    whole && !closing
      ? {
          sheetY: offset,
          screenH: far,
          plain: true,
          onClosed: () => {
            thrown.current = true;
            close();
          },
        }
      : undefined,
  );

  // Slide out (together with the keyboard, if it's up), then unmount.
  useEffect(() => {
    if (!closing) return;
    const typing = keyboard.get() > 0;
    if (typing) Keyboard.dismiss();
    offset.set(
      withTiming(travel, typing ? KEYBOARD : thrown.current ? THROWN : CLOSE, (done) => {
        if (done) scheduleOnRN(onClosed);
      }),
    );
  }, [closing, travel, offset, keyboard, onClosed]);

  // Sit on top of the keyboard (prompts).
  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", (e) => {
      keyboard.set(
        withTiming(Math.max(0, e.endCoordinates.height + 12 - padBottom), KEYBOARD),
      );
    });
    const hide = Keyboard.addListener("keyboardWillHide", () => {
      keyboard.set(withTiming(0, KEYBOARD));
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [keyboard, padBottom]);

  const leave = () => {
    // With other things in the sheet than what's being typed, the keyboard goes first.
    if (!unsaved && !(dialog.kind === "custom" && Keyboard.isVisible())) return close();
    Keyboard.dismiss();
    offset.set(withSpring(0, { damping: 26, stiffness: 320 }));
  };

  const pan = usePanGesture({
    // On its way out: catching it again would leave it stuck half way.
    enabled: !closing,
    activeOffsetY: 6,
    failOffsetX: [-24, 24],
    onUpdate: (e) => {
      "worklet";
      // Follow the finger down; resist a little going up.
      offset.set(
        e.translationY > 0 ? e.translationY : e.translationY / 6,
      );
    },
    onDeactivate: (e) => {
      "worklet";
      if (e.translationY > travel * 0.3 || e.velocityY > 900) {
        scheduleOnRN(leave);
      } else {
        offset.set(withSpring(0, { damping: 26, stiffness: 320 }));
      }
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: offset.get() - Math.min(keyboard.get(), room) }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(offset.get(), [0, travel], [1, 0], "clamp"),
  }));

  // Lists that scroll and text you're editing get the drag on the header only.
  const long =
    dialog.kind === "actions" &&
    dialog.actions.filter((a) => !a.quick).length * ACTION_H +
      (dialog.actions.some((a) => a.quick) ? QUICK_H : 0) >
      screenH - insets.top - padBottom - 160;
  const scrolls =
    dialog.kind === "custom" || dialog.kind === "prompt" || long;
  const header = (
    <View style={{ paddingTop: 10 }}>
      <View style={styles.grabber} />
      {dialog.kind !== "confirm"
        ? dialog.title
          ? (
            <View style={{ marginBottom: 8 }}>
              <Text variant="heading" numberOfLines={1}>
                {dialog.title}
              </Text>
              {dialog.kind === "actions" && dialog.subtitle ? (
                <Text variant="caption">{dialog.subtitle}</Text>
              ) : null}
            </View>
          )
          : null
        : null}
    </View>
  );

  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents={closing ? "none" : "auto"}
    >
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={leave}
          accessibilityLabel="Close"
        />
      </Animated.View>
      <View pointerEvents="box-none" style={styles.wrap} onLayout={(e) => setSpaceH(e.nativeEvent.layout.height)}>
        <Animated.View
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            // Slide in from just below the screen once we know the height (only the first time,
            // so a tag list growing doesn't replay it).
            if (!sheetH && !closing) {
              offset.set(h);
              offset.set(withTiming(0, OPEN));
            }
            setSheetH(h);
          }}
          style={[
            styles.sheet,
            { paddingBottom: padBottom },
            sheetStyle,
          ]}
        >
          <View pointerEvents="none" style={styles.below} />
          {whole ? (
            <SheetSwipe value={swipe}>
              <GestureDetector gesture={swipe.pan}>
                <View>
                  {header}
                  <SheetContent dialog={dialog} close={close} />
                </View>
              </GestureDetector>
            </SheetSwipe>
          ) : scrolls ? (
            <>
              <GestureDetector gesture={pan}>{header}</GestureDetector>
              {long ? (
                <SheetScroll max={screenH}>
                  <SheetContent dialog={dialog} close={close} />
                </SheetScroll>
              ) : (
                <SheetContent
                  dialog={dialog}
                  close={close}
                  onUnsaved={setUnsaved}
                />
              )}
            </>
          ) : (
            <GestureDetector gesture={pan}>
              <View>
                {header}
                <SheetContent dialog={dialog} close={close} />
              </View>
            </GestureDetector>
          )}
        </Animated.View>
      </View>
    </View>
  );
}

function SheetContent({
  dialog,
  close,
  onUnsaved,
}: {
  dialog: Dialog;
  close: () => void;
  onUnsaved?: (unsaved: boolean) => void;
}): ReactNode {
  switch (dialog.kind) {
    case "actions":
      return (
        <>
          <QuickActions actions={dialog.actions.filter((a) => a.quick)} />
          <ActionRows actions={dialog.actions.filter((a) => !a.quick)} />
        </>
      );
    case "custom":
      return dialog.render();
    case "prompt":
      return (
        <PromptBody
          key={dialog.title + (dialog.initial ?? "")}
          dialog={dialog}
          onCancel={close}
          onUnsaved={onUnsaved}
        />
      );
    case "confirm":
      return (
        <View style={{ gap: 10, paddingTop: 4 }}>
          <Text variant="heading">{dialog.title}</Text>
          {dialog.message ? (
            <Text variant="caption">{dialog.message}</Text>
          ) : null}
          <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
            <View style={{ flex: 1 }}>
              <Button title="Cancel" variant="secondary" onPress={close} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title={dialog.confirmLabel ?? "OK"}
                variant={dialog.destructive ? "danger" : "primary"}
                onPress={() => {
                  dialog.resolve(true);
                  ui.dismiss();
                }}
              />
            </View>
          </View>
        </View>
      );
  }
}

const run = (a: SheetAction) => {
  ui.dismiss();
  a.onPress();
};

/** What you reach for most, as buttons side by side: a shorter menu, and always in the same spot. */
function QuickActions({ actions }: { actions: SheetAction[] }) {
  if (!actions.length) return null;
  return (
    <View style={styles.quickRow}>
      {actions.map((a) => (
        <Touchable key={a.label} haptics onPress={() => run(a)} accessibilityLabel={a.label} style={styles.quick}>
          {a.icon}
          <Text numberOfLines={1} style={styles.quickText}>
            {a.quick}
          </Text>
        </Touchable>
      ))}
    </View>
  );
}

function ActionRows({ actions }: { actions: SheetAction[] }) {
  return actions.map((a, i) => (
    <View key={a.label}>
      {a.separatorBefore && i > 0 ? <View style={styles.sep} /> : null}
      <Touchable haptics onPress={() => run(a)} style={styles.action}>
        {a.icon}
        <Text
          style={{
            flex: 1,
            fontFamily: fonts.regular,
            fontSize: 16,
            color: a.destructive ? colors.danger : colors.text,
          }}
        >
          {a.label}
        </Text>
        {a.detail ? <Text style={styles.detail}>{a.detail}</Text> : null}
        {a.selected ? (
          <Check size={20} color={colors.text} strokeWidth={2} />
        ) : a.opens ? (
          <ChevronRight size={18} color={colors.textFaint} strokeWidth={2} />
        ) : null}
      </Touchable>
    </View>
  ));
}

function PromptBody({
  dialog,
  onCancel,
  onUnsaved,
}: {
  dialog: Extract<Dialog, { kind: "prompt" }>;
  onCancel: () => void;
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const [text, setText] = useState(dialog.initial ?? "");
  const submit = () => {
    const v = text.trim();
    dialog.resolve(v || (dialog.allowEmpty ? "" : null));
    ui.dismiss();
  };
  return (
    <View style={{ gap: 16 }}>
      <Field
        autoFocus
        value={text}
        onChangeText={(v) => {
          setText(v);
          if (dialog.multiline) onUnsaved?.(v.trim() !== (dialog.initial ?? "").trim());
        }}
        placeholder={dialog.placeholder}
        onSubmitEditing={dialog.multiline ? undefined : submit}
        returnKeyType="done"
        keyboardType={dialog.numeric ? "number-pad" : undefined}
        multiline={dialog.multiline}
        style={
          dialog.multiline
            ? { height: 110, paddingTop: 14, textAlignVertical: "top", backgroundColor: colors.surfaceHigh }
            : { backgroundColor: colors.surfaceHigh }
        }
        // One line gets replaced; long text gets added to, so the first key mustn't wipe it.
        selectTextOnFocus={!dialog.multiline}
      />
      {dialog.toggle ? <PromptSwitch toggle={dialog.toggle} /> : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button title="Cancel" variant="secondary" onPress={onCancel} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title={dialog.confirmLabel ?? "OK"}
            onPress={submit}
            disabled={!text.trim() && !dialog.allowEmpty}
          />
        </View>
      </View>
    </View>
  );
}

function PromptSwitch({ toggle }: { toggle: PromptToggle }) {
  const [on, setOn] = useState(toggle.on);
  return (
    <View style={styles.promptSwitch}>
      {toggle.icon}
      <Text variant="label" style={{ flex: 1 }}>
        {toggle.label}
      </Text>
      <Switch
        value={on}
        onValueChange={(next) => {
          setOn(next);
          toggle.onChange(next);
        }}
        accessibilityLabel={toggle.label}
      />
    </View>
  );
}

export function Toast({ scope = "root" }: { scope?: string }) {
  const active = useUi((s) =>
    s.hosts.length ? s.hosts[s.hosts.length - 1] === scope : scope === "root",
  );
  return active ? <ToastView inSheet={scope !== "root"} /> : null;
}

function ToastView({ inSheet }: { inSheet?: boolean }) {
  const toast = useUi((s) => s.toast);
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  const { action } = toast;
  return (
    <View
      pointerEvents={action ? "box-none" : "none"}
      // The track sheet already starts below the status bar.
      style={[styles.toastWrap, { top: inSheet ? 12 : insets.top + 12 }]}
    >
      <View style={styles.toast}>
        <Text style={{ fontFamily: fonts.medium, color: colors.accentText }}>
          {toast.message}
        </Text>
        {action ? (
          <Touchable
            hitSlop={12}
            haptics
            onPress={() => {
              useUi.setState({ toast: null });
              action.onPress();
            }}
          >
            <Text style={{ fontFamily: fonts.bold, color: colors.accentText }}>
              {action.label}
            </Text>
          </Touchable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  promptSwitch: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 2 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.6)" },
  wrap: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "flex-end",
  },
  sheet: {
    width: "100%",
    maxWidth: MAX_WIDTH * 0.75,
    backgroundColor: colors.surface,
    paddingHorizontal: 20,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: "continuous",
  },
  // The sheet goes on under the edge of the screen, so nothing shows between it and a keyboard on the move.
  below: { position: "absolute", top: "100%", left: 0, right: 0, height: 500, marginTop: -1, backgroundColor: colors.surface },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: 14,
  },
  quickRow: { flexDirection: "row", gap: 8, marginTop: 4, marginBottom: 10 },
  quick: {
    flex: 1,
    height: QUICK_H - 14,
    borderRadius: 16,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 4,
    backgroundColor: colors.surfaceHigh,
  },
  quickText: { fontFamily: fonts.medium, fontSize: 12, color: colors.text },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 12,
  },
  detail: { fontSize: 15, color: colors.textDim, marginRight: -6 },
  sep: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginVertical: 4,
  },
  toastWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 100,
  },
  toast: {
    backgroundColor: colors.accent,
    flexDirection: "row",
    gap: 16,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
  },
});
