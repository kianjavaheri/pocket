import { Check, ChevronRight, X } from 'lucide-react-native';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { isPhoneBrowser, isTouchBrowser } from '@/lib/device';
import { type Dialog, type MenuDialog, type SheetAction, ui, useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom } from './desktop/dom';
import { followFinger } from './fingerDrag';
import { PhoneToast } from './PhoneToast';
import { Button, Field, IconButton, Text, Touchable } from './primitives';

/*
 * Desktop/web dialogs: actions and custom content open as a menu at the pointer (like a native
 * context menu); prompt/confirm open as a small centered dialog. Escape or clicking away closes.
 */

let lastPointer = { x: 0, y: 0 };
/** The dropdown last pressed (`data-menu-anchor`: the side to line up with). Its menu opens right under it. */
let lastAnchor: { side: string; rect: DOMRect } | null = null;
if (typeof window !== 'undefined') {
  const track = (e: MouseEvent) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    const el = e.type === 'pointerdown' && e.button === 0 ? (e.target as HTMLElement).closest?.<HTMLElement>('[data-menu-anchor]') : null;
    lastAnchor = el ? { side: el.dataset.menuAnchor!, rect: el.getBoundingClientRect() } : null;
  };
  window.addEventListener('pointerdown', track, true);
  window.addEventListener('contextmenu', track, true);
}

const MENU_W = 248;
const popIn = {
  animationName: { from: { opacity: 0, transform: [{ scale: 0.96 }, { translateY: -4 }] }, to: { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }] } },
  animationDuration: '130ms',
  animationTimingFunction: 'ease-out',
} as const;
const fadeIn = { animationName: { from: { opacity: 0 }, to: { opacity: 1 } }, animationDuration: '120ms' } as const;

/** The one in the root layout is over everything. The iPhone's sheets need their own (`scope`); here that would show it twice. */
export const DialogHost = ({ scope }: { scope?: string; inline?: boolean }) => (scope ? null : <Dialogs />);

function Dialogs() {
  const dialog = useUi((s) => s.dialog);
  const close = useUi((s) => s.close);

  useEffect(() => {
    if (!dialog) return;
    // Capture: text fields keep their key presses to themselves, and Escape has to work in them too.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog, close]);

  if (!dialog) return null;
  const centered = dialog.kind === 'prompt' || dialog.kind === 'confirm' || (dialog.kind === 'custom' && !!dialog.centered);
  if (dialog.kind === 'custom' && dialog.sheet && isTouchBrowser) return <PullUp dialog={dialog} onClose={close} />;
  if (dialog.kind === 'custom' && dialog.panel) {
    return (
      <View style={styles.layer}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.lightScrim, fadeIn]} />
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" />
        <Panel key={dialog.title} dialog={dialog} onClose={close} />
      </View>
    );
  }

  return (
    <View style={styles.layer}>
      {centered ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, fadeIn]} /> : null}
      <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" />
      {centered ? (
        <View pointerEvents="box-none" style={styles.center}>
          <Animated.View style={[styles.card, dialog.kind === 'custom' && dialog.width ? { maxWidth: dialog.width } : null, popIn]}>
            {dialog.kind === 'prompt' ? <PromptBody key={dialog.title + (dialog.initial ?? '')} dialog={dialog} onCancel={close} /> : null}
            {dialog.kind === 'confirm' ? <ConfirmBody dialog={dialog} onCancel={close} /> : null}
            {dialog.kind === 'custom' ? (
              <View style={{ gap: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={[styles.dialogTitle, { flex: 1 }]}>{dialog.title}</Text>
                  {/* On a phone it covers nearly everything: hardly any room to tap beside it. */}
                  {isTouchBrowser ? (
                    <View style={{ marginVertical: -12, marginRight: -10 }}>
                      <IconButton label="Close" size={40} hideTitle onPress={close}>
                        <X size={18} color={colors.textDim} strokeWidth={2} />
                      </IconButton>
                    </View>
                  ) : null}
                </View>
                {dialog.render()}
              </View>
            ) : null}
          </Animated.View>
        </View>
      ) : (
        <Menu key={JSON.stringify([dialog.kind, dialog.title])} dialog={dialog} />
      )}
    </View>
  );
}

const UP = { duration: 320, easing: Easing.out(Easing.cubic) };
const DOWN = { duration: 210, easing: Easing.in(Easing.cubic) };

/** On a phone: up from the bottom, and closed by pulling it down at the top. */
function PullUp({ dialog, onClose }: { dialog: Extract<Dialog, { kind: 'custom' }>; onClose: () => void }) {
  const { height } = useWindowDimensions();
  const y = useSharedValue(height);
  useEffect(() => {
    y.set(withTiming(0, UP));
  }, [y]);
  const leave = () => y.set(withTiming(height, DOWN, (done) => done && scheduleOnRN(onClose)));
  const pull = (e: PointerEvent) =>
    followFinger(e, 1, {
      start: () => {},
      move: (by) => y.set(Math.max(0, by)),
      end: (by, velocity, canceled) => {
        if (!canceled && (by > height * 0.2 || velocity > 650)) leave();
        else y.set(withTiming(0, DOWN));
      },
    });
  // From anywhere on it, as long as the list under the finger is at its top. A browser only leaves a swipe to the
  // page when its first move is taken, so this can't be done with pointer events.
  const box = useRef<React.ComponentRef<typeof View>>(null);
  const drive = useRef({ height, leave });
  useEffect(() => {
    drive.current = { height, leave };
  });
  useEffect(() => {
    const el = box.current as unknown as HTMLElement | null;
    if (!el) return;
    let from: { x: number; y: number; t: number } | null = null;
    let pulling = false;
    let last = { y: 0, t: 0, v: 0 };
    const down = (e: TouchEvent) => {
      from = null;
      pulling = false;
      if (e.touches.length !== 1) return;
      for (let at = e.target as HTMLElement | null; at && at !== el; at = at.parentElement) {
        // Handles do their own dragging.
        if (at.scrollTop > 0 || getComputedStyle(at).touchAction === 'none') return;
      }
      const t = e.touches[0]!;
      from = { x: t.clientX, y: t.clientY, t: e.timeStamp };
      last = { y: t.clientY, t: e.timeStamp, v: 0 };
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const t = e.touches[0]!;
      const by = t.clientY - from.y;
      if (!pulling) {
        if (by <= 0 || Math.abs(t.clientX - from.x) > by) {
          from = null;
          return;
        }
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      const dt = e.timeStamp - last.t;
      if (dt > 0) last = { y: t.clientY, t: e.timeStamp, v: ((t.clientY - last.y) / dt) * 1000 };
      y.set(Math.max(0, by));
    };
    const up = (e: TouchEvent) => {
      if (!pulling || !from) return;
      const by = last.y - from.y;
      const quick = e.timeStamp - last.t < 90 && last.v > 650 && by > 24;
      if (e.type === 'touchend' && (by > drive.current.height * 0.2 || quick)) drive.current.leave();
      else y.set(withTiming(0, DOWN));
      from = null;
      pulling = false;
    };
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
  }, [y]);
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const scrim = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, y.get() / height) }));
  return (
    <View style={styles.layer}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.6)' }, scrim]} />
      <Pressable style={StyleSheet.absoluteFill} onPress={leave} accessibilityLabel="Close" />
      <Animated.View style={[styles.pullUp, sheet]}>
        <View {...dom({ onPointerDown: pull })} style={styles.pullHandle}>
          <View style={styles.grabber} />
        </View>
        <View ref={box}>{dialog.render()}</View>
      </Animated.View>
    </View>
  );
}

/** The page area beside the sidebar (what a panel centres on), falling back to the window. */
function mainArea(width: number, height: number) {
  const el = typeof document !== 'undefined' ? document.getElementById('main-area') : null;
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : { x: 0, y: 0, w: width, h: height };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** No text selection across the app while dragging a panel. */
const setBodySelect = (v: string) => document.body.style.setProperty('user-select', v);

/**
 * A window over the page: about 40% of it by area, centred on the page area, the page still
 * visible around it. Drag it by the title bar.
 */
function Panel({ dialog, onClose }: { dialog: Extract<Dialog, { kind: 'custom' }>; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const [start] = useState(() => {
    const a = mainArea(width, height);
    const w = clamp(Math.round(a.w * 0.63), Math.min(400, width - 16), 760);
    const h = clamp(Math.round(a.h * 0.63), Math.min(380, height - 16), height - 16);
    return { w, h, left: a.x + (a.w - w) / 2, top: a.y + (a.h - h) / 2 };
  });
  const [pos, setPos] = useState({ left: start.left, top: start.top });
  // The window may have shrunk since: stay inside it.
  const w = Math.min(start.w, width - 16);
  const h = Math.min(start.h, height - 16);
  const [drag, setDrag] = useState<{ x: number; y: number; left: number; top: number } | null>(null);

  const end = () => {
    setDrag(null);
    setBodySelect('');
  };
  const bar = dom({
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest?.('button, [role="button"]')) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDrag({ x: e.clientX, y: e.clientY, left: pos.left, top: pos.top });
      setBodySelect('none');
    },
    onPointerMove: (e: PointerEvent) => {
      if (!drag || !(e.buttons & 1)) return;
      // Keep the title bar on screen so it can always be grabbed again.
      setPos({ left: clamp(drag.left + e.clientX - drag.x, 60 - start.w, window.innerWidth - 60), top: clamp(drag.top + e.clientY - drag.y, 0, window.innerHeight - 44) });
    },
    onPointerUp: end,
    onPointerCancel: end,
  });

  return (
    <Animated.View style={[styles.panel, popIn, { left: clamp(pos.left, 60 - w, width - 60), top: clamp(pos.top, 0, Math.max(0, height - 44)), width: w, height: h }]}>
      <View {...bar} style={[styles.panelBar, drag && ({ cursor: 'grabbing' } as object)]}>
        <Text numberOfLines={1} style={[styles.dialogTitle, { flex: 1, fontSize: 14 }]}>
          {dialog.title}
        </Text>
        <IconButton label="Close" size={26} onPress={onClose}>
          <X size={14} color={colors.textDim} />
        </IconButton>
      </View>
      <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 16, paddingBottom: 16 }}>{dialog.render()}</View>
    </Animated.View>
  );
}

/** A menu's laid-out size (the pop-in scales it, which this ignores), kept up to date as its content grows. */
function useSize() {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  useLayoutEffect(() => {
    const el = ref.current as unknown as HTMLElement | null;
    if (!el) return;
    const measure = () => setSize((s) => (s?.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return [ref, size] as const;
}

const ITEM_H = 30;
const widthOf = (d: MenuDialog) => (d.kind === 'custom' && d.width ? d.width : MENU_W);
/** Opening a submenu: long enough that sweeping past doesn't flash it. */
const OPEN_MS = 70;
/** Leaving it for another item: long enough to cut the corner on the way into the submenu. */
const LEAVE_MS = 220;

function Menu({ dialog }: { dialog: MenuDialog }) {
  const { width, height } = useWindowDimensions();
  const [anchor] = useState(lastPointer);
  const [button] = useState(lastAnchor);
  const [ref, size] = useSize();
  /** The open submenu, and where its item is from the top of this menu. */
  const [sub, setSub] = useState<{ label: string; dialog: MenuDialog; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Open down-right of the pointer; flip when it would run off the window.
  const menuW = widthOf(dialog);
  const w = size?.w ?? menuW;
  const h = size?.h ?? 0;
  let left = anchor.x + w + 8 > width ? Math.max(8, anchor.x - w) : anchor.x;
  let top = anchor.y + h + 8 > height ? Math.max(8, anchor.y - h) : anchor.y + 2;
  if (button) {
    const { side, rect } = button;
    left = clamp(side === 'right' ? rect.right - w : rect.left, 8, Math.max(8, width - w - 8));
    const below = rect.bottom + 6;
    top = below + h + 8 > height ? Math.max(8, Math.min(rect.top - 6, height - 8) - h) : below;
  }
  // Where it opened is where it stays. What's in it may get shorter (a search): lined up with the pointer again, it
  // jumped away from under the one typing. Only growing past the window's edge moves it.
  const [opened, setOpened] = useState<number | null>(null);
  if (size && opened === null) setOpened(top);
  if (opened !== null) top = Math.max(8, Math.min(opened, height - h - 8));
  // Narrow windows have no space beside the menu: there a submenu takes its place, on click.
  const roomBeside = left + w + MENU_W + 4 <= width || left - MENU_W - 4 >= 0;

  const openSub = (a: SheetAction, el: HTMLElement) => {
    clearTimeout(timer.current);
    const menu = ref.current as unknown as HTMLElement | null;
    if (!a.submenu || !menu || sub?.label === a.label) return;
    // Up from the item's bottom: a divider above it is part of the same element.
    setSub({ label: a.label, dialog: a.submenu(), y: el.offsetTop + el.offsetHeight - ITEM_H - menu.scrollTop });
  };
  const point = (a: SheetAction, el: HTMLElement) => {
    clearTimeout(timer.current);
    if (sub?.label === a.label) return;
    if (a.submenu && roomBeside) timer.current = setTimeout(() => openSub(a, el), sub ? LEAVE_MS : OPEN_MS);
    else if (sub) timer.current = setTimeout(() => setSub(null), LEAVE_MS);
  };

  return (
    <>
      <Animated.View ref={ref} style={[styles.menu, popIn, { left, top, width: Math.min(menuW, width - 16), opacity: size ? 1 : 0, maxHeight: height - 16 }]}>
        {dialog.title ? (
          <View style={styles.menuHeader}>
            <Text numberOfLines={1} style={styles.menuTitle}>
              {dialog.title}
            </Text>
            {dialog.kind === 'actions' && dialog.subtitle ? <Text style={styles.menuSub}>{dialog.subtitle}</Text> : null}
          </View>
        ) : null}
        <MenuBody dialog={dialog} openLabel={sub?.label} onPoint={point} onOpen={roomBeside ? openSub : undefined} />
      </Animated.View>
      {sub ? <Submenu key={sub.label} dialog={sub.dialog} left={left} right={left + w} y={top + sub.y} onEnter={() => clearTimeout(timer.current)} /> : null}
    </>
  );
}

/** Beside the item it belongs to: on the right, or on the left when there's no room. */
function Submenu({ dialog, left, right, y, onEnter }: { dialog: MenuDialog; left: number; right: number; y: number; onEnter: () => void }) {
  const { width, height } = useWindowDimensions();
  const [ref, size] = useSize();
  const w = widthOf(dialog);
  const x = right + w + 4 <= width ? right - 3 : Math.max(4, left - w + 3);
  // Its first item lines up with the one pointed at.
  const top = clamp(y - 5, 8, Math.max(8, height - (size?.h ?? 0) - 8));
  return (
    <Animated.View ref={ref} {...dom({ onMouseEnter: onEnter })} style={[styles.menu, fadeIn, { left: x, top, width: w, opacity: size ? 1 : 0, maxHeight: height - 16 }]}>
      <MenuBody dialog={dialog} />
    </Animated.View>
  );
}

function MenuBody({
  dialog,
  openLabel,
  onPoint,
  onOpen,
}: {
  dialog: MenuDialog;
  /** The item whose submenu is open. */
  openLabel?: string;
  onPoint?: OnItem;
  /** Clicking an item with a submenu, when that can open beside it. */
  onOpen?: OnItem;
}) {
  if (dialog.kind === 'custom') return <View style={{ paddingHorizontal: 6, paddingBottom: 4 }}>{dialog.render()}</View>;
  return dialog.actions.map((a, i) => <MenuRow key={a.label} action={a} divider={!!a.separatorBefore && i > 0} open={openLabel === a.label} onPoint={onPoint} onOpen={onOpen} />);
}

type OnItem = (a: SheetAction, el: HTMLElement) => void;

function MenuRow({ action: a, divider, open, onPoint, onOpen }: { action: SheetAction; divider: boolean; open: boolean; onPoint?: OnItem; onOpen?: OnItem }) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  return (
    <View ref={ref} {...dom({ onMouseEnter: (e: MouseEvent) => onPoint?.(a, e.currentTarget as HTMLElement) })}>
      {divider ? <View style={styles.sep} /> : null}
      <MenuItem
        label={a.label}
        icon={a.icon}
        destructive={a.destructive}
        selected={a.selected}
        opens={a.opens || !!a.submenu}
        keys={a.keys}
        open={open}
        onPress={() => {
          if (a.submenu && onOpen) return onOpen(a, ref.current as unknown as HTMLElement);
          ui.dismiss();
          a.onPress();
        }}
      />
    </View>
  );
}

function MenuItem({ label, icon, destructive, selected, opens, keys, open, onPress }: { label: string; icon?: React.ReactNode; destructive?: boolean; selected?: boolean; opens?: boolean; keys?: string; open?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} aria-expanded={opens ? !!open : undefined} style={({ hovered }: { hovered?: boolean }) => [styles.item, (hovered || open) && { backgroundColor: colors.surfaceHigh }]}>
      <View style={styles.itemIcon}>{icon}</View>
      <Text style={[styles.itemLabel, destructive && { color: colors.danger }]}>{label}</Text>
      {selected ? <Check size={15} color={colors.text} strokeWidth={2} /> : opens ? <ChevronRight size={14} color={colors.textFaint} strokeWidth={2} /> : keys && !isPhoneBrowser ? <Text style={styles.itemKeys}>{keys}</Text> : null}
    </Pressable>
  );
}

function PromptBody({ dialog, onCancel }: { dialog: Extract<Dialog, { kind: 'prompt' }>; onCancel: () => void }) {
  const [text, setText] = useState(dialog.initial ?? '');
  const submit = () => {
    const v = text.trim();
    if (!v && !dialog.allowEmpty) return;
    dialog.resolve(v);
    ui.dismiss();
  };
  return (
    <View style={{ gap: 14 }}>
      <Text style={styles.dialogTitle}>{dialog.title}</Text>
      <Field
        autoFocus
        value={text}
        onChangeText={setText}
        placeholder={dialog.placeholder}
        onSubmitEditing={dialog.multiline ? undefined : submit}
        onKeyPress={(e) => {
          const ne = e.nativeEvent as unknown as KeyboardEvent;
          if (dialog.multiline && ne.key === 'Enter' && (ne.metaKey || ne.ctrlKey)) submit();
        }}
        multiline={dialog.multiline}
        style={[styles.field, dialog.multiline ? { height: 96, paddingTop: 10, textAlignVertical: 'top' } : null]}
        selectTextOnFocus={!dialog.multiline}
      />
      <View style={styles.buttons}>
        <Button size="sm" title="Cancel" variant="secondary" onPress={onCancel} />
        <Button size="sm" title={dialog.confirmLabel ?? 'OK'} onPress={submit} disabled={!text.trim() && !dialog.allowEmpty} />
      </View>
    </View>
  );
}

function ConfirmBody({ dialog, onCancel }: { dialog: Extract<Dialog, { kind: 'confirm' }>; onCancel: () => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.dialogTitle}>{dialog.title}</Text>
      {dialog.message ? <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textDim }}>{dialog.message}</Text> : null}
      <View style={[styles.buttons, { marginTop: 10 }]}>
        <Button size="sm" title="Cancel" variant="secondary" onPress={onCancel} />
        <Button
          size="sm"
          title={dialog.confirmLabel ?? 'OK'}
          variant={dialog.destructive ? 'danger' : 'primary'}
          autoFocus
          onPress={() => {
            dialog.resolve(true);
            ui.dismiss();
          }}
        />
      </View>
    </View>
  );
}

export const Toast = ({ scope }: { scope?: string }) => (scope ? null : isPhoneBrowser ? <PhoneToast /> : <Toasts />);

function Toasts() {
  const toast = useUi((s) => s.toast);
  if (!toast) return null;
  const { action } = toast;
  return (
    <View pointerEvents={action ? 'box-none' : 'none'} style={styles.toastWrap}>
      <Animated.View key={toast.id} style={[styles.toast, popIn]}>
        <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: colors.text }}>{toast.message}</Text>
        {action ? (
          <Touchable
            onPress={() => {
              useUi.setState({ toast: null });
              action.onPress();
            }}
            hitSlop={8}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.text, textDecorationLine: 'underline' }}>{action.label}</Text>
          </Touchable>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'fixed' as 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  lightScrim: { backgroundColor: 'rgba(0,0,0,0.22)' },
  panel: {
    position: 'absolute',
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#34343A',
    boxShadow: '0 24px 70px rgba(0,0,0,0.6)',
    overflow: 'hidden',
  },
  pullUp: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingBottom: 'max(16px, env(safe-area-inset-bottom))' as unknown as number,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
    userSelect: 'none',
  } as object,
  pullHandle: { height: 34, marginHorizontal: -20, paddingTop: 10, alignItems: 'center', touchAction: 'none' } as object,
  grabber: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  panelBar: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingLeft: 16, paddingRight: 10, cursor: 'grab' as 'auto' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: {
    width: '100%',
    maxWidth: 380,
    // Whatever is in it can be reached on any screen.
    maxHeight: '100%',
    overflow: 'auto' as 'scroll',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2E2E33',
    boxShadow: '0 24px 64px rgba(0,0,0,0.6)',
  },
  dialogTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text, letterSpacing: -0.2 },
  field: { height: 38, fontSize: 14, borderRadius: 8, paddingHorizontal: 12 },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  menu: {
    position: 'absolute',
    width: MENU_W,
    backgroundColor: '#18181B',
    borderRadius: 10,
    paddingVertical: 5,
    paddingHorizontal: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#303036',
    boxShadow: '0 12px 40px rgba(0,0,0,0.55)',
    overflow: 'scroll' as 'hidden',
  },
  menuHeader: { paddingHorizontal: 9, paddingTop: 5, paddingBottom: 6 },
  menuTitle: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textDim },
  menuSub: { fontSize: 11, color: colors.textFaint, marginTop: 1 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: '#303036', marginVertical: 4, marginHorizontal: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 9, height: ITEM_H, paddingHorizontal: 8, borderRadius: 6, cursor: 'default' as 'auto' },
  itemIcon: { width: 16, alignItems: 'center', transform: [{ scale: 0.8 }] },
  itemKeys: { fontSize: 12, color: colors.textFaint, marginLeft: 8 },
  itemLabel: { flex: 1, fontFamily: fonts.regular, fontSize: 13, color: colors.text },
  toastWrap: { position: 'fixed' as 'absolute', left: 0, right: 0, bottom: 96, alignItems: 'center', zIndex: 1100 },
  toast: {
    flexDirection: 'row',
    gap: 14,
    backgroundColor: '#1D1D21',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#34343A',
    boxShadow: '0 8px 28px rgba(0,0,0,0.5)',
  },
});
