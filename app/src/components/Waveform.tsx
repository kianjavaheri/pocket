import { useMemo, useRef, useState } from 'react';
import { type GestureResponderEvent, type LayoutChangeEvent, Platform, View } from 'react-native';
import { GestureDetector, type LongPressGesture, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, type SharedValue, useAnimatedStyle } from 'react-native-reanimated';

import { colors } from '@/theme';
import { type Grid, barStart } from '@shared/bars';
import { SLOT, waveSlots } from '@/lib/waveSlots';
import { barsToShow, barStep } from './BarRuler';
import { useSeekStyle } from './seekStyle';

/** Bar lines stay this far apart. */
const LINE_GAP = 11;
const HANDLE_HIT = 28;
/** Height of the plain line version (mostly touch area; the line itself is 4pt). */
const LINE_H = 32;
const clamp01 = (f: number) => Math.min(1, Math.max(0, f));
const native = Platform.OS !== 'web';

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
  holdGesture,
}: {
  peaks: number[] | null;
  progress: number; // 0..1
  /** The same, gliding (glide.ts), and where the finger is while there's one: for the ball on the line. */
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
  onLoopChange?: (start: number, end: number, final: boolean) => void;
  /** iPhone: a gesture on a parent that must keep running alongside this one (the sheet's "finger on the waveform" guard). */
  holdGesture?: LongPressGesture;
}) {
  const line = useSeekStyle((s) => s.style === 'line');
  const height = line ? LINE_H : waveHeight;
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const x0 = useRef(0);
  const preview = (f: number | null) => {
    setDrag(f);
    onScrub?.(f);
  };
  /** iPhone: what the current touch is doing, decided where it lands. */
  const touch = useRef<{ mode: 'seek' | 'start' | 'end'; grab: number; x: number; moved: boolean; width: number; loop: { start: number; end: number } | null }>({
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
  const pan = usePanGesture({
    enabled: native && !!onSeek,
    minDistance: 0,
    runOnJS: true,
    shouldCancelWhenOutside: false,
    hitSlop: { top: 8, bottom: 8 },
    simultaneousWith: holdGesture,
    onBegin: (e) => {
      const w = Math.max(1, width);
      const t = touch.current;
      t.width = w;
      t.x = e.x;
      t.moved = false;
      t.loop = loop ?? null;
      t.mode = 'seek';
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
      t.x = e.x;
      if (t.mode === 'seek') preview(clamp01(e.x / t.width));
      else moveHandle(e.x, false);
    },
    onFinalize: (e) => {
      const t = touch.current;
      if (t.mode === 'seek') {
        // A plain tap never "activates" a drag, so it arrives here as canceled: it still means "go there".
        // Only a drag the system interrupted is dropped.
        if (!e.canceled || !t.moved) onSeek?.(clamp01(t.x / t.width));
        preview(null);
      } else if (t.moved) moveHandle(t.x, true);
    },
  });

  function moveHandle(x: number, final: boolean) {
    const t = touch.current;
    if (!t.loop) return;
    const f = clamp01((x - t.grab) / t.width);
    const gap = 8 / t.width;
    if (t.mode === 'start') onLoopChange?.(Math.min(f, t.loop.end - gap), t.loop.end, final);
    else onLoopChange?.(t.loop.start, Math.max(f, t.loop.start + gap), final);
  }

  const lines = useMemo(() => (grid?.grid ? barsToShow(grid.grid, grid.duration, width, LINE_GAP).map((n) => barStart(grid.grid!, n) / grid.duration) : []), [grid, width]);
  const { pitch, slots } = useMemo(() => {
    const step = grid?.grid && barStep(grid.grid, grid.duration, width, LINE_GAP);
    return waveSlots(peaks, width, step ? { first: grid.grid!.start / grid.duration, step: (step * grid.grid!.bar) / grid.duration } : null);
  }, [peaks, grid, width]);
  /** A line goes in the gap in front of the bar that starts there. */
  const before = (line ? 0 : (pitch - SLOT) / 2) + 0.5;

  const shown = drag ?? progress;
  const frac = (e: GestureResponderEvent) => clamp01((e.nativeEvent.pageX - x0.current) / Math.max(1, width));

  const view = (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{ height }}
      onStartShouldSetResponder={() => !native && !!onSeek}
      onMoveShouldSetResponder={() => !native && !!onSeek}
      onResponderGrant={(e) => {
        x0.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
        preview(frac(e));
      }}
      onResponderMove={(e) => preview(frac(e))}
      onResponderRelease={(e) => {
        onSeek?.(frac(e));
        preview(null);
      }}
      onResponderTerminate={() => preview(null)}>
      {/* Children ignore touches so locationX is always relative to this container. */}
      {line ? <SeekLine at={at} width={width} active={drag != null} loop={loop} /> : null}
      <View pointerEvents="none" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: pitch - SLOT, marginLeft: slots[0]?.x ?? 0 }}>
        {(line ? [] : slots).map(({ x, v }, i) => {
          const f = (x + SLOT / 2) / width;
          const outside = loop && (f < loop.start || f > loop.end);
          return (
            <View
              key={i}
              style={{
                width: SLOT,
                height: Math.max(2, v * height),
                borderRadius: SLOT / 2,
                // Outside of the loop nothing plays: the same on both sides, whether it's been played or not.
                backgroundColor: x / width < shown && !outside ? colors.accent : '#3A3936',
                opacity: outside ? 0.35 : 1,
              }}
            />
          );
        })}
      </View>
      {lines.map((f, i) => (
        <View key={`b${i}`} pointerEvents="none" style={{ position: 'absolute', left: f * width - before, top: line ? 10 : 0, bottom: line ? 10 : 0, width: 1, backgroundColor: 'rgba(242,239,230,0.13)' }} />
      ))}
      {width > 0 && grid
        ? grid.sections.map((s) => (
            <View key={`s${s}`} pointerEvents="none" style={{ position: 'absolute', left: (s / grid.duration) * width - before - 0.25, top: line ? 4 : -4, bottom: -4, width: 1.5, backgroundColor: 'rgba(242,239,230,0.55)' }} />
          ))
        : null}
      {width > 0 &&
        marks.map((m, i) =>
          m.end != null && m.end > m.at ? (
            <View
              key={`m${i}`}
              pointerEvents="none"
              style={{ position: 'absolute', left: m.at * width, width: Math.max(6, (m.end - m.at) * width), top: line ? 1 : -10, height: 4, borderRadius: 2, backgroundColor: m.color, opacity: m.dim ? 0.35 : 0.9 }}
            />
          ) : (
            <View
              key={`m${i}`}
              pointerEvents="none"
              style={{ position: 'absolute', left: m.at * width - 3, top: line ? 0 : -11, width: 6, height: 6, borderRadius: 3, backgroundColor: m.color, opacity: m.dim ? 0.35 : 1 }}
            />
          ),
        )}
      {width > 0 && loop ? (
        <>
          <View
            pointerEvents="none"
            style={{ position: 'absolute', left: loop.start * width, width: (loop.end - loop.start) * width, top: -4, bottom: -4, borderRadius: 4, backgroundColor: 'rgba(242,239,230,0.07)' }}
          />
          <LoopHandle side="start" loop={loop} width={width} height={height} onChange={onLoopChange} />
          <LoopHandle side="end" loop={loop} width={width} height={height} onChange={onLoopChange} />
        </>
      ) : null}
    </View>
  );
  return native ? <GestureDetector gesture={pan}>{view}</GestureDetector> : view;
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
  onChange?: (start: number, end: number, final: boolean) => void;
}) {
  const origin = useRef(0);
  const minGap = 8 / width; // keep the handles from crossing
  const at = side === 'start' ? loop.start : loop.end;
  const left = at * width - HANDLE_HIT / 2;

  const move = (e: GestureResponderEvent, final: boolean) => {
    const f = Math.min(1, Math.max(0, (e.nativeEvent.pageX - origin.current) / width));
    const next = side === 'start' ? { start: Math.min(f, loop.end - minGap), end: loop.end } : { start: loop.start, end: Math.max(f, loop.start + minGap) };
    onChange?.(next.start, next.end, final);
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
