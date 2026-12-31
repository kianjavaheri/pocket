import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type GestureResponderEvent, type LayoutChangeEvent, Platform, View } from 'react-native';
import { GestureDetector, type LongPressGesture, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { colors, fonts } from '@/theme';
import { type Grid, barStart } from '@shared/bars';
import { SLOT, type Slots, waveSlots } from '@/lib/waveSlots';
import { barsToShow, barStep } from './BarRuler';
import { Text } from './primitives';
import { useSeekStyle } from './seekStyle';
import { type Part, useFixedPoint, WHOLE } from './waveView';

/** Bar lines stay this far apart. */
const LINE_GAP = 11;
const HANDLE_HIT = 28;
/** Height of the plain line version (mostly touch area; the line itself is 4pt). */
export const LINE_H = 32;
const clamp01 = (f: number) => Math.min(1, Math.max(0, f));
const web = Platform.OS === 'web';
let alt = false;
if (web && typeof window !== 'undefined') {
  const look = (e: Event) => void (alt = !!(e as KeyboardEvent).altKey);
  for (const name of ['pointermove', 'pointerdown', 'keydown', 'keyup', 'blur']) window.addEventListener(name, look, { capture: true, passive: true });
}
/** ⌥ or Alt is down: things go where you put them, not onto a bar line. */
export const altHeld = () => alt;
const native = !web;

export interface WaveMark {
  /** 0..1 */
  at: number;
  /** 0..1 — a range note when set. */
  end?: number | null;
  color: string;
  dim?: boolean;
}

/**
 * Tap or drag anywhere to seek. Renders the stored 200-point summary resampled to fit the
 * width (lib/waveSlots.ts); falls back to a flat line when the waveform hasn't been computed yet.
 * People who turned the waveform off (Profile → Appearance) get a line with a ball instead.
 * With `loop`, the region is highlighted and two drag handles pop out; without it, nothing extra.
 * Zoomed in (`part`, see SongWave.tsx) everything here is counted across what's shown, so some of it is below 0 or above 1.
 */
export function Waveform({
  peaks,
  progress,
  at,
  onSeek,
  onScrub,
  height: waveHeight = 72,
  marks = [],
  bars: grid,
  loop,
  onLoopChange,
  one,
  onOne,
  holdGesture,
  part = WHOLE,
  onZoom,
  wide,
}: {
  peaks: ArrayLike<number> | null;
  progress: number; // 0..1
  /** The same of all of the song, gliding (glide.ts), and where the finger is while there's one: for the ball on the line. */
  at: SharedValue<number>;
  onSeek?: (fraction: number) => void;
  /** Where the finger is while scrubbing (for a live time readout); null once it's let go. */
  onScrub?: (fraction: number | null) => void;
  height?: number;
  /** Notes: dots, or short bars for ranges. */
  marks?: WaveMark[];
  /** Bar lines (thinned out to fit) and where sections start, in seconds of `duration`. */
  bars?: { grid: Grid | null; sections: number[]; duration: number };
  /** Loop region as fractions. */
  loop?: { start: number; end: number } | null;
  /** `free`: Alt is held. */
  onLoopChange?: (start: number, end: number, final: boolean, free: boolean) => void;
  /** The line that says where bar 1 starts, while that's being set. */
  one?: number | null;
  onOne?: (f: number) => void;
  /** iPhone: a gesture on a parent that must keep running alongside this one (the sheet's "finger on the waveform" guard). */
  holdGesture?: LongPressGesture;
  /** The part of the song that's shown; `peaks` are of all of it. */
  part?: Part;
  /** iPhone: two fingers. `by` times closer, around `f`; and `moved` along, in parts of the width. */
  onZoom?: (by: number, f: number, moved: number) => void;
  /** Its width, where that's known: measuring it takes a frame. */
  wide?: number;
}) {
  const line = useSeekStyle((s) => s.style === 'line');
  const height = line ? LINE_H : waveHeight;
  const [measured, setWidth] = useState(0);
  const width = wide || measured;
  const [drag, setDrag] = useState<number | null>(null);
  const x0 = useRef(0);
  const preview = (f: number | null) => {
    setDrag(f);
    onScrub?.(f);
  };
  /** iPhone: what the current touch is doing, decided where it lands. */
  const touch = useRef<{ mode: 'seek' | 'start' | 'end' | 'one'; grab: number; x: number; moved: boolean; width: number; loop: { start: number; end: number } | null }>({
    mode: 'seek',
    grab: 0,
    x: 0,
    moved: false,
    width: 1,
    loop: null,
  });

  // On iPhone the waveform takes the touch natively the moment the finger moves, so the page scroll
  // (or the sheet) can't steal a scrub or a loop-handle drag halfway through. The old JS responders
  // were cancelled whenever the finger drifted a little vertically.
  /** There was more than one finger: then none of them seeks. */
  const several = useRef(false);
  const pan = usePanGesture({
    enabled: native && !!onSeek,
    minDistance: 0,
    runOnJS: true,
    shouldCancelWhenOutside: false,
    hitSlop: { top: 8, bottom: 8 },
    simultaneousWith: holdGesture,
    onTouchesDown: (e) => {
      if (e.numberOfTouches < 2 || touch.current.mode !== 'seek') return;
      several.current = true;
      preview(null);
    },
    onBegin: (e) => {
      several.current = false;
      const w = Math.max(1, width);
      const t = touch.current;
      t.width = w;
      t.x = e.x;
      t.moved = false;
      t.loop = loop ?? null;
      t.mode = 'seek';
      if (one != null && onOne && Math.abs(e.x - one * w) <= HANDLE_HIT / 2) {
        t.mode = 'one';
        t.grab = e.x - one * w;
        return;
      }
      if (loop && onLoopChange) {
        const ds = Math.abs(e.x - loop.start * w);
        const de = Math.abs(e.x - loop.end * w);
        const near = Math.min(ds, de);
        if (near <= HANDLE_HIT / 2) {
          t.mode = de < ds || (de === ds && e.x > loop.end * w) ? 'end' : 'start';
          t.grab = e.x - (t.mode === 'start' ? loop.start : loop.end) * w;
          return;
        }
      }
      preview(clamp01(e.x / w));
    },
    onActivate: () => {
      touch.current.moved = true;
    },
    onUpdate: (e) => {
      const t = touch.current;
      if (several.current) return;
      t.x = e.x;
      if (t.mode === 'seek') preview(clamp01(e.x / t.width));
      else if (t.mode === 'one') onOne?.(clamp01((e.x - t.grab) / t.width));
      else moveHandle(e.x, false);
    },
    onFinalize: (e) => {
      const t = touch.current;
      if (t.mode === 'seek') {
        // A plain tap never "activates" a drag, so it arrives here as canceled: it still means "go there".
        // Only a drag the system interrupted is dropped.
        if (!several.current && (!e.canceled || !t.moved)) onSeek?.(clamp01(t.x / t.width));
        preview(null);
      } else if (t.mode !== 'one' && t.moved) moveHandle(t.x, true);
    },
  });

  const pinched = useRef({ scale: 1, x: 0 });
  const pinch = usePinchGesture({
    enabled: native && !!onZoom,
    runOnJS: true,
    simultaneousWith: holdGesture,
    onActivate: (e) => {
      pinched.current = { scale: e.scale, x: e.focalX };
    },
    onUpdate: (e) => {
      const was = pinched.current;
      // A finger was lifted: the middle of them is somewhere else now.
      const by = Math.abs(e.focalX - was.x) > 60 ? 0 : (was.x - e.focalX) / Math.max(1, width);
      onZoom?.(e.scale / was.scale, clamp01(e.focalX / Math.max(1, width)), by);
      pinched.current = { scale: e.scale, x: e.focalX };
    },
  });
  const fingers = useSimultaneousGestures(pan, pinch);

  function moveHandle(x: number, final: boolean) {
    const t = touch.current;
    if (!t.loop) return;
    const f = clamp01((x - t.grab) / t.width);
    const gap = 8 / t.width;
    if (t.mode === 'start') onLoopChange?.(Math.min(f, t.loop.end - gap), t.loop.end, final, false);
    else onLoopChange?.(t.loop.start, Math.max(f, t.loop.start + gap), final, false);
  }

  const lines = useMemo(() => (grid?.grid ? barsToShow(grid.grid, grid.duration, width, LINE_GAP).map((n) => barStart(grid.grid!, n) / grid.duration) : []), [grid, width]);
  const setting = one != null;
  const { pitch, slots } = useMemo(() => {
    // (While the bars are being moved the sound stays as it's drawn.)
    const step = !setting && grid?.grid && barStep(grid.grid, grid.duration, width, LINE_GAP);
    return waveSlots(peaks, width, step ? { first: grid.grid!.start / grid.duration, step: (step * grid.grid!.bar) / grid.duration } : null, part);
  }, [peaks, grid, width, part, setting]);
  /** A line goes in the gap in front of the bar that starts there. */
  const before = (line ? 0 : (pitch - SLOT) / 2) + 0.5;

  const shown = drag ?? progress;
  const close = part !== WHOLE;
  const inside = (f: number) => f >= -0.002 && f <= 1.002;
  const frac = (e: GestureResponderEvent) => clamp01((e.nativeEvent.pageX - x0.current) / Math.max(1, width));

  const view = (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{ height }}
      onStartShouldSetResponder={() => !native && !!onSeek}
      onMoveShouldSetResponder={() => !native && !!onSeek}
      onResponderGrant={(e) => {
        x0.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
        several.current = false;
        preview(frac(e));
      }}
      onResponderMove={(e) => {
        // Two fingers in a phone's browser zoom (SongWave.tsx).
        if (e.nativeEvent.touches?.length > 1) several.current = true;
        preview(several.current ? null : frac(e));
      }}
      onResponderRelease={(e) => {
        if (!several.current) onSeek?.(frac(e));
        preview(null);
      }}
      onResponderTerminate={() => preview(null)}>
      {/* Children ignore touches so locationX is always relative to this container. */}
      {line ? <SeekLine at={at} width={width} active={drag != null} loop={loop} /> : null}
      {line ? null : (
        <View pointerEvents="none" style={{ flex: 1, overflow: close ? 'hidden' : 'visible' }}>
          {/* Close up the song goes through each bar slowly enough to see: there it's filled as it plays, not one bar at a time. */}
          <Bars slots={slots} pitch={pitch} width={width} height={height} from={loop?.start} to={loop?.end} played={close ? 0 : shown} />
          {close && width > 0 ? <Played at={at} part={part} width={width} height={height} slots={slots} pitch={pitch} from={loop?.start} to={loop?.end} /> : null}
        </View>
      )}
      {lines.map((f, i) => (
        <View key={`b${i}`} pointerEvents="none" style={{ position: 'absolute', left: f * width - before, top: line ? 10 : 0, bottom: line ? 10 : 0, width: 1, backgroundColor: 'rgba(242,239,230,0.13)' }} />
      ))}
      {width > 0 && grid
        ? grid.sections.filter((s) => inside(s / grid.duration)).map((s) => (
            <View key={`s${s}`} pointerEvents="none" style={{ position: 'absolute', left: (s / grid.duration) * width - before - 0.25, top: line ? 4 : -4, bottom: -4, width: 1.5, backgroundColor: 'rgba(242,239,230,0.55)' }} />
          ))
        : null}
      {width > 0 &&
        marks.map((m, i) =>
          m.end != null && m.end > m.at ? m.end < 0 || m.at > 1 ? null : (
            <View
              key={`m${i}`}
              pointerEvents="none"
              style={{ position: 'absolute', left: Math.max(0, m.at) * width, width: Math.max(6, (Math.min(1, m.end) - Math.max(0, m.at)) * width), top: line ? 1 : -10, height: 4, borderRadius: 2, backgroundColor: m.color, opacity: m.dim ? 0.35 : 0.9 }}
            />
          ) : !inside(m.at) ? null : (
            <View
              key={`m${i}`}
              pointerEvents="none"
              style={{ position: 'absolute', left: m.at * width - 3, top: line ? 0 : -11, width: 6, height: 6, borderRadius: 3, backgroundColor: m.color, opacity: m.dim ? 0.35 : 1 }}
            />
          ),
        )}
      {width > 0 && one != null && inside(one) ? <OneHandle at={one} width={width} height={height} onMove={onOne} /> : null}
      {width > 0 && loop ? (
        <>
          <View
            pointerEvents="none"
            style={{ position: 'absolute', left: clamp01(loop.start) * width, width: (clamp01(loop.end) - clamp01(loop.start)) * width, top: -4, bottom: -4, borderRadius: 4, backgroundColor: 'rgba(242,239,230,0.07)' }}
          />
          {inside(loop.start) ? <LoopHandle side="start" loop={loop} width={width} height={height} onChange={onLoopChange} /> : null}
          {inside(loop.end) ? <LoopHandle side="end" loop={loop} width={width} height={height} onChange={onLoopChange} /> : null}
        </>
      ) : null}
    </View>
  );
  return native ? <GestureDetector gesture={fingers}>{view}</GestureDetector> : view;
}

/** The waveform itself. `from` and `to`: the loop. `played`: up to where it's bright. `lit`: only what plays, all of it bright. */
const Bars = memo(function Bars({ slots, pitch, width, height, from, to, played, lit }: { slots: Slots['slots']; pitch: number; width: number; height: number; from?: number; to?: number; played: number; lit?: boolean }) {
  return (
    <View style={{ height, flexDirection: 'row', alignItems: 'center', gap: pitch - SLOT, marginLeft: slots[0]?.x ?? 0 }}>
      {slots.map(({ x, v }, i) => {
        const f = (x + SLOT / 2) / width;
        const outside = from !== undefined && to !== undefined && (f < from || f > to);
        return (
          <View
            key={i}
            style={{
              width: SLOT,
              flexShrink: 0,
              height: Math.max(2, v * height),
              borderRadius: SLOT / 2,
              // Outside of the loop nothing plays: the same on both sides, whether it's been played or not.
              backgroundColor: (lit || x / width < played) && !outside ? colors.accent : '#3A3936',
              opacity: outside ? (lit ? 0 : 0.35) : 1,
            }}
          />
        );
      })}
    </View>
  );
});

/** On the web: moves it there now, not a frame later. */
export function putAt(el: unknown, x: number) {
  if (web && el) (el as HTMLElement).style.transform = `translateX(${x}px)`;
}

/** Zoomed in: the bright part and a line at its end, gliding. A window that moves over it, and what's in it the other way. */
function Played({ at, part, width, height, ...bars }: { at: SharedValue<number>; part: Part; width: number; height: number; slots: Slots['slots']; pitch: number; from?: number; to?: number }) {
  const fixed = useFixedPoint(part);
  /** All of the song this close up. */
  const long = width / (part.to - part.from);
  /** From the start of what's drawn to the fixed point. */
  const off = (fixed - part.from) * long;
  // What the lines go by. In shared values, so the ones that are moving never go by what was drawn before.
  const [fixedNow, longNow] = [useSharedValue(fixed), useSharedValue(long)];
  const open = useAnimatedStyle(() => ({ transform: [{ translateX: (at.get() - fixedNow.get()) * longNow.get() }] }));
  const back = useAnimatedStyle(() => ({ transform: [{ translateX: -(at.get() - fixedNow.get()) * longNow.get() }] }));
  const line = useAnimatedStyle(() => ({ transform: [{ translateX: (at.get() - fixedNow.get()) * longNow.get() }] }));
  const [a, b, c] = [useRef<React.ComponentRef<typeof View>>(null), useRef<React.ComponentRef<typeof View>>(null), useRef<React.ComponentRef<typeof View>>(null)];
  useLayoutEffect(() => {
    fixedNow.set(fixed);
    longNow.set(long);
    const now = (at.get() - fixed) * long;
    putAt(a.current, now);
    putAt(b.current, -now);
    putAt(c.current, now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixed, long]);
  return (
    <>
      <Animated.View ref={a} style={[{ position: 'absolute', left: off - long, top: 0, width: long, height, overflow: 'hidden' }, open]}>
        <Animated.View ref={b} style={[{ position: 'absolute', left: long - off, top: 0, width, height }, back]}>
          <Bars {...bars} width={width} height={height} played={1} lit />
        </Animated.View>
      </Animated.View>
      <Animated.View ref={c} style={[{ position: 'absolute', left: off - 0.75, top: 0, bottom: 0, width: 1.5, backgroundColor: colors.accent }, line]} />
    </>
  );
}

/** With the space around it. */
export const MAP_H = web ? 16 : 20;
/** Under a waveform that's zoomed in: all of the song, and the part that's shown. Drag it to go along the song. */
export function PartBar({ part, at, onMove, holdGesture }: { part: Part; /** Where the song is, 0 to 1 of all of it. */ at: SharedValue<number>; /** In parts of what's shown. */ onMove: (by: number) => void; holdGesture?: LongPressGesture }) {
  const [width, setWidth] = useState(0);
  const [held, setHeld] = useState(false);
  const last = useRef(0);
  const x0 = useRef(0);
  const span = part.to - part.from;
  /** Beside it: it comes to the finger first. */
  const down = (x: number) => {
    setHeld(true);
    last.current = x;
    const f = x / Math.max(1, width);
    if (f < part.from || f > part.to) onMove((f - (part.from + part.to) / 2) / span);
  };
  const move = (x: number) => {
    onMove((x - last.current) / Math.max(1, width) / span);
    last.current = x;
  };
  const pan = usePanGesture({ enabled: native, minDistance: 0, runOnJS: true, shouldCancelWhenOutside: false, simultaneousWith: holdGesture, onBegin: (e) => down(e.x), onUpdate: (e) => move(e.x), onFinalize: () => setHeld(false) });
  const head = useAnimatedStyle(() => ({ transform: [{ translateX: at.get() * width - 1 }] }));
  const bar = (
    <View
      accessibilityLabel="The part of the song that’s shown. Drag to move along it"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => web}
      onMoveShouldSetResponder={() => web}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        x0.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
        down(e.nativeEvent.locationX);
      }}
      onResponderMove={(e) => move(e.nativeEvent.pageX - x0.current)}
      onResponderRelease={() => setHeld(false)}
      onResponderTerminate={() => setHeld(false)}
      style={[{ height: MAP_H, justifyContent: 'center' }, web && ({ touchAction: 'none', cursor: held ? 'grabbing' : 'grab' } as object)]}>
      <View pointerEvents="none" style={{ height: 4, borderRadius: 2, backgroundColor: '#222124', overflow: 'hidden' }}>
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: part.from * width, width: Math.max(14, span * width), borderRadius: 2, backgroundColor: held ? '#7C7A75' : '#55534F' }} />
        <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 2, backgroundColor: colors.accent }, head]} />
      </View>
    </View>
  );
  return native ? <GestureDetector gesture={pan}>{bar}</GestureDetector> : bar;
}

/** The plain version: a thin line with a ball at the playhead, which grows under a finger. */
function SeekLine({ at, width, active, loop }: { at: SharedValue<number>; width: number; active: boolean; loop?: { start: number; end: number } | null }) {
  const ball = active ? 18 : 12;
  // With a loop, the line is only bright where it plays.
  const [from, to] = loop ? [loop.start * width, loop.end * width] : [0, width];
  const done = useAnimatedStyle(() => ({ transform: [{ translateX: Math.min(0, at.get() * width - to) }] }));
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: at.get() * width }] }));
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: LINE_H / 2 - 2, height: 4, borderRadius: 2, backgroundColor: '#3A3936', opacity: loop ? 0.45 : 1 }} />
      {loop ? <View style={{ position: 'absolute', left: from, width: to - from, top: LINE_H / 2 - 2, height: 4, backgroundColor: '#3A3936' }} /> : null}
      {width > 0 ? (
        <>
          <View style={{ position: 'absolute', left: from, width: to - from, top: LINE_H / 2 - 2, height: 4, borderRadius: 2, overflow: 'hidden' }}>
            <Animated.View style={[{ width: to - from, height: 4, backgroundColor: colors.accent }, done]} />
          </View>
          <Animated.View style={[{ position: 'absolute', left: -ball / 2, top: (LINE_H - ball) / 2, width: ball, height: ball, borderRadius: ball / 2, backgroundColor: colors.accent }, place]} />
        </>
      ) : null}
    </View>
  );
}

/** Where bar 1 starts. It moves as far as the pointer does, wherever it was taken hold of. */
function OneHandle({ at, width, height, onMove }: { at: number; width: number; height: number; onMove?: (f: number) => void }) {
  const from = useRef({ x: 0, at: 0 });
  return (
    <View
      accessibilityLabel="Bar 1. Drag it to where the first bar starts"
      pointerEvents={native ? 'none' : 'auto'}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        from.current = { x: e.nativeEvent.pageX, at };
      }}
      onResponderMove={(e) => onMove?.(clamp01(from.current.at + (e.nativeEvent.pageX - from.current.x) / width))}
      style={[{ position: 'absolute', left: at * width - HANDLE_HIT / 2, width: HANDLE_HIT, top: -10, height: height + 14, alignItems: 'center', zIndex: 3 }, web && ({ cursor: 'ew-resize' } as object)]}>
      <View pointerEvents="none" style={{ width: 2, flex: 1, borderRadius: 1, backgroundColor: colors.on }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: HANDLE_HIT / 2 - 1, height: 16, minWidth: 16, paddingHorizontal: 5, borderRadius: 4, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, backgroundColor: colors.on, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, color: colors.accentText }}>1</Text>
      </View>
    </View>
  );
}

/** One edge of the loop. Wide invisible hit area around a slim line with a grab tab. */
function LoopHandle({
  side,
  loop,
  width,
  height,
  onChange,
}: {
  side: 'start' | 'end';
  loop: { start: number; end: number };
  width: number;
  height: number;
  onChange?: (start: number, end: number, final: boolean, free: boolean) => void;
}) {
  const origin = useRef(0);
  const free = useRef(false);
  const minGap = 8 / width; // keep the handles from crossing
  const at = side === 'start' ? loop.start : loop.end;
  const left = at * width - HANDLE_HIT / 2;

  const move = (e: GestureResponderEvent, final: boolean) => {
    const f = Math.min(1, Math.max(0, (e.nativeEvent.pageX - origin.current) / width));
    const next = side === 'start' ? { start: Math.min(f, loop.end - minGap), end: loop.end } : { start: loop.start, end: Math.max(f, loop.start + minGap) };
    // Let go together with the mouse, Alt still counts.
    if (!final) free.current = altHeld();
    onChange?.(next.start, next.end, final, free.current);
  };

  return (
    <Animated.View
      entering={Platform.OS === 'web' ? undefined : FadeIn.duration(160)}
      exiting={Platform.OS === 'web' ? undefined : FadeOut.duration(120)}
      pointerEvents={native ? 'none' : 'auto'}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        // Container's page x: where the finger is, minus where it landed inside this handle.
        origin.current = e.nativeEvent.pageX - left - e.nativeEvent.locationX;
        free.current = altHeld();
      }}
      onResponderMove={(e) => move(e, false)}
      onResponderRelease={(e) => move(e, true)}
      style={[{ position: 'absolute', left, width: HANDLE_HIT, top: -8, height: height + 16, alignItems: 'center' }, Platform.OS === 'web' && ({ cursor: 'ew-resize' } as object)]}>
      <View pointerEvents="none" style={{ width: 2, flex: 1, borderRadius: 1, backgroundColor: colors.accent }} />
      <View
        pointerEvents="none"
        style={{ position: 'absolute', [side === 'start' ? 'top' : 'bottom']: 0, width: 10, height: 14, borderRadius: 3, backgroundColor: colors.accent }}
      />
    </Animated.View>
  );
}
