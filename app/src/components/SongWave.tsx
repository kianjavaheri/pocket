// The waveform on a song's page, with what belongs to it: bars, sections, notes and the loop. It can be zoomed in:
// two fingers on a trackpad or a screen, or ⌘ (Ctrl) and the wheel.
import type { Grid } from '@shared/bars';
import type { SongMarker } from '@shared/types';
import { LocateFixed, Minus, Plus, ZoomIn, ZoomOut } from 'lucide-react-native';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import type { LongPressGesture } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle, useFrameCallback, useSharedValue } from 'react-native-reanimated';

import { isPhoneBrowser } from '@/lib/device';
import { colors, fonts } from '@/theme';
import { BarRuler, type MarkerTools, rulerHeight } from './BarRuler';
import { Text, Touchable, useToolInk } from './primitives';
import { LINE_H, MAP_H, PartBar, putAt, type WaveMark, Waveform } from './Waveform';
import { useSeekStyle } from './seekStyle';
import { type Strip, useFixedPoint, type WaveView, WHOLE } from './waveView';

const web = Platform.OS === 'web';

export function SongWave({
  view,
  peaks,
  duration,
  at,
  height,
  marks,
  bars,
  sections,
  loop,
  onLoopChange,
  one,
  onOne,
  markers,
  onSeek,
  onScrub,
  hold,
  guard = (inside) => inside,
}: {
  view: WaveView;
  peaks: number[] | null;
  duration: number;
  at: SharedValue<number>;
  height: number;
  marks: WaveMark[];
  bars: { grid: Grid | null; sections: number[]; duration: number };
  sections: SongMarker[];
  loop: { start: number; end: number } | null;
  /** `free`: Alt is held, so it goes anywhere. */
  onLoopChange: (start: number, end: number, final: boolean, free: boolean) => void;
  /** While bar 1 is being put in its place: where that is, 0 to 1. */
  one?: number | null;
  onOne?: (f: number) => void;
  /** What can be done with the sections' names. */
  markers?: MarkerTools;
  onSeek: (f: number) => void;
  onScrub: (f: number | null) => void;
  /** iPhone: a finger on it never pulls the sheet. `guard` puts what listens for that around it. */
  hold?: LongPressGesture;
  guard?: (inside: ReactNode) => ReactNode;
}) {
  const { on, can, zoom, move, grip, strip } = view;
  /** What's drawn: what's shown, or some more around that while it follows the song. */
  const part = strip ?? view.part;
  const span = part.to - part.from;
  const [width, setWidth] = useState(0);
  /** How wide the drawing is. */
  const wide = strip ? (span / strip.span) * width : width;
  const middle = useMiddle(at, duration, view.follow, view.still, view.file);
  /** From all of the song to what's drawn, and back. */
  const into = (f: number) => (f - part.from) / span;
  const out = (f: number) => part.from + f * span;
  const shownBars = useMemo(
    () => (on ? { grid: bars.grid && { ...bars.grid, start: bars.grid.start - part.from * bars.duration }, sections: bars.sections.map((s) => s - part.from * bars.duration), duration: bars.duration * span } : bars),
    [bars, on, part, span],
  );

  const box = useRef<React.ComponentRef<typeof View>>(null);
  const latest = useRef({ zoom, move });
  useEffect(() => {
    latest.current = { zoom, move };
  });
  useEffect(() => {
    const el = box.current as unknown as HTMLElement | null;
    if (!web || !can || !el) return;
    const spot = (x: number) => {
      const r = el.getBoundingClientRect();
      return Math.min(1, Math.max(0, (x - r.left) / Math.max(1, r.width)));
    };
    const wheel = (e: WheelEvent) => {
      const px = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // A trackpad sends many small steps, a wheel a few big ones.
        const by = Math.max(-60, Math.min(60, e.deltaY * px));
        latest.current.zoom(Math.exp(-by * (Math.abs(by) < 20 ? 0.012 : 0.006)), spot(e.clientX));
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        // Sideways it moves along the song. Up and down the page scrolls, as everywhere on it.
        e.preventDefault();
        latest.current.move(((e.deltaX || e.deltaY) * px) / Math.max(1, el.clientWidth));
      }
    };
    // The Mac app's web view and Safari have events of their own for two fingers.
    let scale = 1;
    const pinchStart = (e: Event) => {
      e.preventDefault();
      scale = 1;
    };
    const pinch = (e: Event) => {
      e.preventDefault();
      if (fingers) return;
      const g = e as Event & { scale: number; clientX: number };
      latest.current.zoom(g.scale / scale, spot(g.clientX));
      scale = g.scale;
    };
    let fingers: { apart: number; middle: number } | null = null;
    const two = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]];
      return a && b ? { apart: Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), middle: (a.clientX + b.clientX) / 2 } : null;
    };
    const touched = (e: TouchEvent) => void (fingers = two(e));
    const slide = (e: TouchEvent) => {
      const now = two(e);
      if (!now || !fingers) return;
      e.preventDefault();
      latest.current.zoom(now.apart / fingers.apart, spot(now.middle));
      latest.current.move((fingers.middle - now.middle) / Math.max(1, el.clientWidth));
      fingers = now;
    };
    const events: [string, (e: never) => void][] = [
      ['wheel', wheel],
      ['gesturestart', pinchStart],
      ['gesturechange', pinch],
      ['touchstart', touched],
      ['touchmove', slide],
      ['touchend', touched],
      ['touchcancel', touched],
    ];
    for (const [name, f] of events) el.addEventListener(name, f as EventListener, { passive: false });
    return () => {
      for (const [name, f] of events) el.removeEventListener(name, f as EventListener);
    };
  }, [can]);

  const plain = useSeekStyle((s) => s.style === 'line');
  return (
    <View>
      {guard(
        <View ref={box} collapsable={false} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={web ? ({ touchAction: 'pan-y' } as object) : null}>
          <Moving strip={strip} width={width} middle={middle} at={at} room={14}>
          <Waveform
            height={height}
            peaks={view.peaks ?? peaks}
            at={at}
            part={part}
            onSeek={(f) => onSeek(out(f))}
            onScrub={(f) => onScrub(f === null ? null : out(f))}
            onZoom={can ? (by, f, moved) => (zoom(by, f), strip ? null : move(moved)) : undefined}
            marks={on ? marks.map((m) => ({ ...m, at: into(m.at), end: m.end != null ? into(m.end) : null })) : marks}
            bars={shownBars}
            loop={on && loop ? { start: into(loop.start), end: into(loop.end) } : loop}
            onLoopChange={(start, end, final, free) => {
              grip(!final);
              onLoopChange(out(start), out(end), final, free);
            }}
            one={one == null ? null : into(one)}
            onOne={onOne && ((f) => onOne(out(f)))}
            holdGesture={hold}
            wide={wide}
          />
          </Moving>
          {/* Room for the ruler, and for what says which part is shown. That's always there, so nothing moves when it's zoomed in. */}
          <View style={{ height: rulerHeight(bars.grid, sections, duration) }} />
          {plain ? null : <View style={{ height: MAP_H }}>{on ? <PartBar part={view.part} at={at} onMove={move} holdGesture={hold} /> : null}</View>}
        </View>,
      )}
      {/* Not inside of that: a finger on a name isn't one on the waveform. */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: plain ? LINE_H : height }}>
        <Moving strip={strip} width={width} middle={middle} at={at}>
          <BarRuler grid={bars.grid} sections={sections} duration={duration} onSeek={onSeek} part={part} tools={markers} wide={wide} />
        </Moving>
      </View>
    </View>
  );
}

/** How fast it catches up after a jump, in ms. */
const EASE = 80;
/** Seconds. The playhead moves less than this from one frame to the next, unless it jumps. */
const STRIDE = 0.12;
/**
 * Where the middle of the view is while it follows: at the playhead, exactly, so pausing doesn't leave anything to catch up
 * with. After a jump it gets there quickly but not at once.
 */
function useMiddle(at: SharedValue<number>, duration: number, follow: boolean, still: boolean, file: unknown): SharedValue<number> {
  const middle = useSharedValue(at.get());
  const seen = useSharedValue(at.get());
  /** How far it still has to go. */
  const off = useSharedValue(0);
  /** (Not by stopping the frames: on the web they don't start again.) */
  const held = useSharedValue(still);
  /** Another file (A/B): the same bar, but somewhere else in it. That's no jump. */
  const other = useSharedValue(false);
  const frames = useFrameCallback((f) => {
    'worklet';
    const now = at.get();
    if (other.get()) {
      other.set(false);
      seen.set(now);
      off.set(0);
      return middle.set(now);
    }
    const step = now - seen.get();
    seen.set(now);
    // Held: it stays, and catches up afterwards.
    if (held.get()) return off.set(now - middle.get());
    let left = off.get();
    if (Math.abs(step) * duration > STRIDE) left += step;
    if (left) {
      left *= Math.exp(-(f.timeSincePreviousFrame ?? 16) / EASE);
      if (Math.abs(left) * duration < 0.001) left = 0;
      off.set(left);
    }
    if (middle.get() !== now - left) middle.set(now - left);
  }, false);
  useEffect(() => {
    if (!follow) return;
    middle.set(at.get());
    seen.set(at.get());
    off.set(0);
  }, [follow, at, middle, seen, off]);
  useLayoutEffect(() => other.set(true), [other, duration, file]);
  useEffect(() => held.set(still), [held, still]);
  useEffect(() => frames.setActive(follow), [frames, follow]);
  return middle;
}

/** `width` 0: it stays. */
function slideTo(f: number, span: number, fixed: number, width: number) {
  'worklet';
  return width ? -((Math.min(1 - span, Math.max(0, f - span / 2)) - fixed) / span) * width : 0;
}

/** With a strip: that slides along under the middle. `room`: above and below, for what sticks out. */
function Moving({ strip, width, middle, at, room = 0, children }: { strip: Strip | null; width: number; middle: SharedValue<number>; at: SharedValue<number>; room?: number; children: ReactNode }) {
  const fixed = useFixedPoint(strip ?? WHOLE);
  const span = strip?.span ?? 1;
  const on = !!strip;
  const [spanNow, fixedNow, wide] = [useSharedValue(span), useSharedValue(fixed), useSharedValue(on ? width : 0)];
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: slideTo(middle.get(), spanNow.get(), fixedNow.get(), wide.get()) }] }));
  const box = useRef<React.ComponentRef<typeof View>>(null);
  // It starts or stops to follow, or is closer up: in its new place together with the new drawing.
  useLayoutEffect(() => {
    spanNow.set(span);
    fixedNow.set(fixed);
    wide.set(on ? width : 0);
    putAt(box.current, slideTo(at.get(), span, fixed, on ? width : 0));
  }, [on, span, fixed, width, at, spanNow, fixedNow, wide]);
  return (
    <View style={strip ? { overflow: 'hidden', paddingVertical: room, marginVertical: -room } : null}>
      <Animated.View ref={box} style={slide}>
        <View style={strip && { width: ((strip.to - strip.from) / span) * width, left: ((strip.from - fixed) / span) * width }}>{children}</View>
      </Animated.View>
    </View>
  );
}

const keys = web && /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';
const amount = (span: number) => (1 / span < 9.95 ? (1 / span).toFixed(1).replace(/\.0$/, '') : String(Math.round(1 / span)));

/** On a computer there's room for the buttons that only zooming in brings: it's kept, so nothing moves. */
const roomy = web && !isPhoneBrowser;

/** Phones, where two fingers are a lot to ask: out, how close it is (a tap goes back to all of the song), and in. */
export function ZoomSteps({ view }: { view: WaveView }) {
  const { on, can, closest, part, step, whole } = view;
  const side = (Icon: typeof Plus, label: string, off: boolean, press: () => void) => (
    <Touchable disabled={off} onPress={press} haptics accessibilityLabel={label} hitSlop={{ top: 8, bottom: 8, left: 8 }} style={{ width: 38, height: 32, alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={16} color={colors.text} strokeWidth={2.1} />
    </Touchable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 16, backgroundColor: 'rgba(242,239,230,0.08)' }}>
      {side(Minus, 'Zoom out', !on, () => step(false))}
      <Touchable onPress={whole} haptics={on} accessibilityLabel={on ? `Zoomed in ${amount(part.to - part.from)} times. Show the whole song` : 'Not zoomed in'} hitSlop={{ top: 8, bottom: 8 }} style={{ width: 40, height: 32, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: on ? colors.text : colors.textDim, fontVariant: ['tabular-nums'] }}>{amount(part.to - part.from)}×</Text>
      </Touchable>
      {side(Plus, 'Zoom in', !can || closest, () => step(true))}
      {/* Beside it, so nothing moves when it's there. */}
      <View style={{ position: 'absolute', left: '100%', marginLeft: 14, height: 32, justifyContent: 'center' }}>
        <FollowButton view={view} size={18} />
      </View>
    </View>
  );
}

/** Computer: in and out again. */
export function ZoomButton({ view, size = 15 }: { view: WaveView; size?: number }) {
  const { on, can, part, toggle } = view;
  const ink = useToolInk();
  if (!can) return null;
  const Icon = on ? ZoomOut : ZoomIn;
  return (
    <Touchable
      onPress={toggle}
      haptics
      accessibilityLabel={on ? 'Show the whole song' : 'Zoom in on the waveform'}
      hint={on ? 'Show the whole song' : `Zoom in. Or pinch, or hold ${keys} and scroll`}
      hitSlop={8}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon size={size} color={on ? colors.accent : ink} strokeWidth={on ? 2.2 : 1.9} />
      {/* (As wide whatever it says, so what's beside it stays where it is.) */}
      {on || roomy ? <Text style={{ minWidth: 24, fontFamily: fonts.regular, fontSize: web ? 11.5 : 12.5, color: colors.text, fontVariant: ['tabular-nums'], opacity: on ? 1 : 0 }}>{on ? `${amount(part.to - part.from)}×` : ''}</Text> : null}
    </Touchable>
  );
}

/** Beside it while it's zoomed in: whether the waveform moves along with the song. */
export function FollowButton({ view, size = 15 }: { view: WaveView; size?: number }) {
  const ink = useToolInk();
  if (!view.on && !roomy) return null;
  const lit = view.follow;
  return (
    <Touchable
      disabled={!view.on}
      onPress={() => view.setFollow(!lit)}
      haptics
      accessibilityLabel="Follow the playhead"
      accessibilityState={{ selected: lit }}
      hint={lit ? 'Stop following the playhead' : 'Follow the playhead: it stays in the middle and the waveform moves along'}
      hitSlop={8}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, visibility: view.on ? 'visible' : 'hidden' } as object}>
      <LocateFixed size={size} color={lit ? colors.on : ink} strokeWidth={lit ? 2.2 : 1.9} />
      {web && !isPhoneBrowser ? <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: lit ? colors.on : ink }}>Follow</Text> : null}
    </Touchable>
  );
}
