// The clips as a strip that slides under a line in the middle. Drag to move it, pinch to zoom, tap to go
// somewhere. The clip under the line is the one the buttons work on, and has a grip at each end to trim it.
import { barStart, gridOf } from '@shared/bars';
import * as E from '@shared/edit';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, type SharedValue, useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic, Text } from '@/components/primitives';
import { colors, coverBg, fonts } from '@/theme';
import { LOUD_RATE, loudOf, type Source, sourceOf } from '../sources';
import { change, layerOf, useEditor } from '../store';
import { type Playhead, SLIDE } from './playhead';

export const STRIP_H = 116;
const GRIP_W = 46;
const GRIP_H = 32;
/** Under the strip, for the grips and the finger on them. */
const GRIP_ROOM = 48;
/** The space between two clips. */
const GAP = 2;
/** The waveform is drawn in pieces of this width, and only the ones around the screen. */
const TILE = 256;
const POINTS = 128;
/** This close, in pixels, the line and the grips stick to bars and clip ends. */
const PULL = 8;
/** A finger that moved less than this only tapped. */
const STILL = 5;
export const MAX_ZOOM = 160;
/** Seconds. Any shorter can't be grabbed. */
const SHORTEST = 0.1;

/** How far out it goes: the whole track in a bit less than half the width. */
export const minZoom = (width: number, total: number) => Math.min(MAX_ZOOM, (width * 0.45) / Math.max(total, 0.1));

/** A clip while one of its ends is dragged, in seconds. */
interface Trim {
  id: string;
  /** Where it starts in its file. */
  from: number;
  length: number;
}
/** Where a layer is in the strip. One by itself has all of it. */
function rowOf(lane: number, lanes: number) {
  const gap = lanes > 1 ? 3 : 0;
  const high = (STRIP_H - 6 - gap * (lanes - 1)) / lanes;
  return { top: 6 + lane * (high + gap), high };
}
/** Pieces of 2^level seconds, from the first to the last one on screen. */
interface Window {
  level: number;
  first: number;
  last: number;
}

/** Bars and sections of a file, in seconds of it. */
function linesOf(s: Source): number[] {
  const end = s.frames / s.rate;
  const out = (s.timed?.bars?.markers ?? []).map((m) => m.atMs / 1000);
  const grid = gridOf(s.timed);
  if (grid) for (let n = 1, t; (t = barStart(grid, n)) < end && n < 5000; n++) if (t >= 0) out.push(t);
  return out;
}

export function Strip({ edit, current, playhead, onTrimming }: { edit: E.Edit; current: E.Clip | undefined; playhead: Playhead; onTrimming: (length: number | null) => void }) {
  const { head, zoom, grab, letGo, goTo } = playhead;
  const [width, setWidth] = useState(0);
  const total = E.totalOf(edit, sourceOf);
  const lanes = E.lanesOf(edit);
  const lowest = minZoom(width, total);
  const [shown, setShown] = useState<Window>({ level: 0, first: 0, last: -1 });
  const trim = useSharedValue<Trim | null>(null);

  // The first time, almost all of it fits. After that only as far in or out as makes sense.
  useEffect(() => {
    if (!width || !total) return;
    const z = zoom.get();
    if (!z) zoom.set(Math.min(MAX_ZOOM, (width * 0.8) / total));
    else if (z < lowest) zoom.set(withTiming(lowest, SLIDE));
  }, [width, total, lowest, zoom]);

  useAnimatedReaction(
    () => {
      const z = zoom.get();
      if (!z || !width) return null;
      const level = Math.floor(Math.log2(TILE / z));
      const t = 2 ** level;
      const half = width / 2 / z;
      return { level, first: Math.floor((head.get() - half) / t) - 1, last: Math.floor((head.get() + half) / t) + 1 };
    },
    (now, was) => {
      if (now && (now.level !== was?.level || now.first !== was.first || now.last !== was.last)) scheduleOnRN(setShown, now);
    },
  );

  /** The nearest bar or clip end, if there's one right there. */
  const lineAt = (t: number) => {
    const reach = PULL / zoom.get();
    let best = t;
    let off = reach;
    const spot = (x: number) => {
      if (Math.abs(x - t) < off) [best, off] = [x, Math.abs(x - t)];
    };
    for (const c of edit.clips) {
      const end = E.endOf(c, sourceOf);
      if (end < t - reach || c.at > t + reach) continue;
      const s = sourceOf(c.src);
      for (const line of linesOf(s)) {
        const x = c.at + (line - c.in / s.rate) / E.speedOf(c);
        if (x > c.at && x < end) spot(x);
      }
      spot(c.at);
      spot(end);
    }
    return best;
  };
  /** Let go: glides on as fast as the finger was, in pixels a second, right onto a bar if it ends near one. */
  const land = (speed: number) => {
    const t = head.get();
    const v = Math.abs(speed) < 40 ? 0 : -speed / zoom.get();
    const to = lineAt(Math.max(0, Math.min(total, t + v * 0.25)));
    // Three times the average speed is how fast this easing starts.
    const duration = v ? Math.max(160, Math.min(1200, (3000 * Math.abs(to - t)) / Math.abs(v))) : 160;
    head.set(
      withTiming(to, { duration, easing: Easing.out(Easing.cubic) }, (done) => {
        'worklet';
        if (done) scheduleOnRN(letGo, to);
      }),
    );
    if (to !== t && !v) haptic();
  };

  const pan = usePanGesture({
    minDistance: STILL,
    shouldCancelWhenOutside: false,
    onActivate: () => {
      'worklet';
      cancelAnimation(head);
      scheduleOnRN(grab);
    },
    onUpdate: (e) => {
      'worklet';
      head.set(Math.max(0, Math.min(total, head.get() - e.changeX / zoom.get())));
    },
    onDeactivate: (e) => {
      'worklet';
      scheduleOnRN(land, e.velocityX);
    },
  });
  const from = useSharedValue(1);
  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
      from.set(zoom.get());
    },
    onUpdate: (e) => {
      'worklet';
      zoom.set(Math.max(lowest, Math.min(MAX_ZOOM, from.get() * e.scale)));
    },
  });
  const tapped = (t: number, y: number) => {
    // On another layer: that's the one to work on now.
    const lane = Math.max(0, Math.min(lanes - 1, Math.floor(((y - 6) / (STRIP_H - 6)) * lanes)));
    if (lanes > 1 && lane !== layerOf(edit, useEditor.getState().layer) && edit.clips.some((c) => E.laneOf(c) === lane && t >= c.at && t < E.endOf(c, sourceOf))) {
      haptic();
      useEditor.setState({ layer: lane });
    }
    goTo(lineAt(t));
  };
  const tap = useTapGesture({
    maxDuration: 300,
    maxDistance: STILL,
    onActivate: (e) => {
      'worklet';
      const t = head.get() + (e.x - width / 2) / zoom.get();
      if (t >= 0 && t <= total) scheduleOnRN(tapped, t, e.y);
    },
  });
  const touch = useSimultaneousGestures(pan, pinch, tap);

  const sliding = useAnimatedStyle(() => ({ transform: [{ translateX: width / 2 - head.get() * zoom.get() }] }));

  /** An end was let go. The clip stays where it is on screen, and the ones next to it close up. */
  const trimmed = (id: string, edge: 'in' | 'out', to: number, by: number) => {
    onTrimming(null);
    const now = useEditor.getState().edit;
    const c = now.clips.find((x) => x.id === id);
    const leave = () => {
      trim.set(null);
      letGo(head.get());
    };
    if (!c) return leave();
    const next = E.trimClip(now, id, edge, to * E.rateOf(c, sourceOf), sourceOf);
    const same = next.clips.find((x) => x.id === id)!;
    if (same.in === c.in && same.out === c.out) return leave();
    const t = playhead.now();
    change(next);
    const length = E.lengthOf(same, sourceOf);
    // Never on the next clip: this is still the one you're working on.
    letGo(Math.max(same.at, Math.min(same.at + length - 0.001, edge === 'in' ? t - by : t)));
  };
  // Only once the clip is drawn with its new length: a frame too early, and it flashes in its old one.
  useEffect(() => {
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => trim.set(null))));
    return () => cancelAnimationFrame(frame);
  }, [edit, trim]);

  const step = 2 ** shown.level;
  const [a, b] = [shown.first * step, (shown.last + 1) * step];
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={styles.strip}>
      {width ? (
        <Animated.View style={[styles.slide, sliding]}>
          {edit.clips.map((c) =>
            c.id === current?.id || (E.endOf(c, sourceOf) >= a && c.at <= b) ? (
              <Block key={c.id} clip={c} number={E.numberOf(edit, c.id)} count={edit.clips.length} lanes={lanes} on={c.id === current?.id} shown={shown} width={width} head={head} zoom={zoom} trim={trim} onTrimming={onTrimming} onTrimmed={trimmed} grab={grab} goTo={goTo} />
            ) : null,
          )}
        </Animated.View>
      ) : null}
      <GestureDetector gesture={touch}>
        <View accessibilityLabel="The clips. Drag to move along them, pinch to zoom." style={styles.touch} />
      </GestureDetector>
      <View pointerEvents="none" style={styles.line}>
        <View style={styles.lineTop} />
      </View>
    </View>
  );
}

interface BlockProps {
  clip: E.Clip;
  number: number;
  count: number;
  /** How many layers there are. */
  lanes: number;
  /** Under the line. */
  on: boolean;
  shown: Window;
  width: number;
  head: SharedValue<number>;
  zoom: SharedValue<number>;
  trim: SharedValue<Trim | null>;
  onTrimming: (length: number | null) => void;
  onTrimmed: (id: string, edge: 'in' | 'out', to: number, by: number) => void;
  /** Stops the sound: the clip would run away from under the finger. */
  grab: () => void;
  goTo: (t: number) => void;
}

function Block({ clip, number, count, lanes, on, shown, width, head, zoom, trim, onTrimming, onTrimmed, grab, goTo }: BlockProps) {
  const { id, gain, fadeIn, fadeOut } = clip;
  const s = sourceOf(clip.src);
  // Seconds of the track, also for what's in the file: a clip that plays twice as fast has half as many.
  const rate = E.rateOf(clip, sourceOf);
  const from = clip.in / rate;
  const length = E.lengthOf(clip, sourceOf);
  const at = useSharedValue(clip.at);
  // After a trim at its start: from where the finger left it.
  useEffect(() => at.set(withTiming(clip.at, SLIDE)), [clip.at, from, length, at]);

  const place = useAnimatedStyle(() => {
    const t = trim.get();
    const held = t?.id === id ? t : null;
    const z = zoom.get();
    return { transform: [{ translateX: at.get() * z }], width: Math.max(3, (held ? held.length : length) * z - GAP) };
  });
  const inside = useAnimatedStyle(() => {
    const t = trim.get();
    return { transform: [{ translateX: -(t?.id === id ? t.from : from) * zoom.get() }] };
  });

  const { top, high } = rowOf(E.laneOf(clip), lanes);
  const step = 2 ** shown.level;
  // Of the one being trimmed also what was cut away: it comes back when you drag.
  const [lo, hi] = on ? [0, s.frames / rate] : [from, from + length];
  const first = Math.max(Math.floor(lo / step), Math.floor((from + shown.first * step - clip.at) / step));
  const end = Math.min(Math.ceil(hi / step), Math.ceil((from + (shown.last + 1) * step - clip.at) / step));
  const tiles = Array.from({ length: Math.max(0, end - first) }, (_, i) => first + i);

  return (
    <Animated.View pointerEvents="box-none" style={[styles.block, { zIndex: on ? 1 : 0 }, place]}>
      <View style={[styles.body, { top, height: high, backgroundColor: coverBg(s.color), opacity: on ? 1 : 0.55 }]}>
        <Animated.View style={[styles.inside, { top: (high - STRIP_H) / 2 }, inside]}>
          <View style={[styles.inside, { top: 0, transform: [{ scaleY: (Math.min(1.6, gain) * high) / (STRIP_H - 6) }] }]}>
            {tiles.map((k) => (
              <Tile key={`${shown.level}:${k}`} source={s} k={k} step={step} speed={E.speedOf(clip)} zoom={zoom} />
            ))}
          </View>
        </Animated.View>
        {fadeIn ? <Fade seconds={fadeIn} zoom={zoom} high={high} /> : null}
        {fadeOut ? <Fade seconds={fadeOut} zoom={zoom} high={high} out /> : null}
        {count > 1 && high >= 24 ? (
          <View style={[styles.number, high < 40 && { top: (high - 18) / 2 }, { backgroundColor: s.color }]}>
            <Text style={styles.numberText}>{number}</Text>
          </View>
        ) : null}
      </View>
      {on ? <View pointerEvents="none" style={[styles.edge, { top, height: high }]} /> : null}
      {on ? (
        <>
          <Grip edge="in" clip={clip} source={s} at={at} width={width} head={head} zoom={zoom} trim={trim} onTrimming={onTrimming} onTrimmed={onTrimmed} grab={grab} goTo={goTo} />
          <Grip edge="out" clip={clip} source={s} at={at} width={width} head={head} zoom={zoom} trim={trim} onTrimming={onTrimming} onTrimmed={onTrimmed} grab={grab} goTo={goTo} />
        </>
      ) : null}
    </Animated.View>
  );
}

/** `step` seconds of a clip's waveform. Drawn once; zooming only squeezes it. */
const Tile = memo(function Tile({ source, k, step, speed, zoom }: { source: Source; k: number; step: number; speed: number; zoom: SharedValue<number> }) {
  const { wave, bars } = useMemo(() => drawTile(source, k, step * speed), [source, k, step, speed]);
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: k * step * zoom.get() }, { scaleX: (step * zoom.get()) / TILE }] }));
  return (
    <Animated.View style={[styles.tile, place]}>
      <Svg width={TILE} height={STRIP_H} viewBox={`0 0 ${TILE} ${STRIP_H}`} preserveAspectRatio="none">
        {bars ? <Path d={bars} fill="rgba(255,255,255,0.13)" /> : null}
        <Path d={wave} fill={source.color} />
      </Svg>
    </Animated.View>
  );
});

function drawTile(s: Source, k: number, step: number) {
  const loud = loudOf(s);
  const top: string[] = [];
  const under: string[] = [];
  const each = step / POINTS;
  for (let i = 0; i <= POINTS; i++) {
    const t = k * step + i * each;
    const a = Math.floor(t * LOUD_RATE);
    if (a >= loud.length) break;
    const b = Math.min(loud.length, Math.max(a + 1, Math.floor((t + each) * LOUD_RATE)));
    let v = 0;
    for (let j = a; j < b; j++) if (loud[j]! > v) v = loud[j]!;
    const h = Math.max(1, (v / 255) * (STRIP_H / 2 - 14));
    const x = (i / POINTS) * TILE;
    top.push(`${x} ${(STRIP_H / 2 - h).toFixed(1)}`);
    under.push(`${x} ${(STRIP_H / 2 + h).toFixed(1)}`);
  }
  let bars = '';
  const grid = gridOf(s.timed);
  // Any closer together they'd be a gray haze.
  if (grid && (grid.bar / step) * TILE > 18) {
    for (let n = Math.max(1, Math.floor((k * step - grid.start) / grid.bar) + 1), t; (t = barStart(grid, n)) < (k + 1) * step; n++) {
      if (t >= k * step) bars += `M${(((t - k * step) / step) * TILE - 0.75).toFixed(1)} 0h1.5v${STRIP_H}h-1.5z`;
    }
  }
  return { wave: top.length ? `M${[...top, ...under.reverse()].join('L')}z` : '', bars };
}

const FADE_W = 100;
/** What a fade takes away, darkened. */
function Fade({ seconds, zoom, high, out }: { seconds: number; zoom: SharedValue<number>; high: number; out?: boolean }) {
  const place = useAnimatedStyle(() => ({ transform: [{ scaleX: (seconds * zoom.get()) / FADE_W }] }));
  return (
    <Animated.View pointerEvents="none" style={[styles.fade, out ? { right: 0, transformOrigin: '100% 50%' } : { left: 0, transformOrigin: '0% 50%' }, place]}>
      <Svg width={FADE_W} height={high} viewBox={`0 0 ${FADE_W} ${STRIP_H}`} preserveAspectRatio="none">
        <Path d={out ? `M0 0H${FADE_W}V${STRIP_H}z` : `M${FADE_W} 0H0V${STRIP_H}z`} fill="rgba(0,0,0,0.6)" />
      </Svg>
    </Animated.View>
  );
}

/** Hangs under an end of the clip: drag it to trim. With its end off the screen it waits at the side, and a tap goes there. */
function Grip({
  edge,
  clip,
  source,
  at,
  width,
  head,
  zoom,
  trim,
  onTrimming,
  onTrimmed,
  grab,
  goTo,
}: Pick<BlockProps, 'clip' | 'width' | 'head' | 'zoom' | 'trim' | 'onTrimming' | 'onTrimmed' | 'grab' | 'goTo'> & { edge: 'in' | 'out'; source: Source; at: SharedValue<number> }) {
  const { id } = clip;
  const isIn = edge === 'in';
  const speed = E.speedOf(clip);
  const rate = source.rate * speed;
  const from = clip.in / rate;
  const length = (clip.out - clip.in) / rate;
  const fileEnd = source.frames / rate;
  const lines = useMemo(() => linesOf(source).map((t) => t / speed), [source, speed]);
  /** The bar it's stuck to, or -1. */
  const stuck = useSharedValue(-1);
  const [off, setOff] = useState(false);

  /** Where its end is on the screen. */
  const spot = useDerivedValue(() => {
    const t = trim.get();
    return width / 2 + (at.get() + (isIn ? 0 : t?.id === id ? t.length : length) - head.get()) * zoom.get();
  });
  useAnimatedReaction(
    () => (isIn ? spot.get() < -1 : spot.get() > width + 1),
    (now, was) => {
      if (now !== was) scheduleOnRN(setOff, now);
    },
  );
  const place = useAnimatedStyle(() => {
    const x = spot.get();
    // Beside the clip, not under it: the two never touch, however short it is.
    return { transform: [{ translateX: isIn ? Math.max(0, GRIP_W + 6 - x) : Math.min(0, width - GRIP_W - 6 - x) }] };
  });

  const pan = usePanGesture({
    minDistance: 0,
    shouldCancelWhenOutside: false,
    onActivate: () => {
      'worklet';
      if (off) return;
      cancelAnimation(head);
      stuck.set(-1);
      trim.set({ id, from, length });
      scheduleOnRN(grab);
      scheduleOnRN(haptic);
      scheduleOnRN(onTrimming, length);
    },
    onUpdate: (e) => {
      'worklet';
      if (trim.get()?.id !== id) return;
      const z = zoom.get();
      const start = isIn ? from : from + length;
      let to = start + e.translationX / z;
      let line = -1;
      let near = PULL / z;
      for (const x of lines) {
        if (Math.abs(x - to) < near) {
          near = Math.abs(x - to);
          line = x;
        }
      }
      if (line >= 0) to = line;
      to = isIn ? Math.max(0, Math.min(from + length - SHORTEST, to)) : Math.min(fileEnd, Math.max(from + SHORTEST, to));
      if (line !== stuck.get()) {
        stuck.set(line);
        if (line >= 0) scheduleOnRN(haptic);
      }
      const by = to - start;
      const next = isIn ? { id, from: to, length: length - by } : { id, from, length: length + by };
      trim.set(next);
      if (isIn) at.set(clip.at + by);
      scheduleOnRN(onTrimming, next.length);
    },
    onFinalize: (e) => {
      'worklet';
      const t = trim.get();
      if (t?.id === id) scheduleOnRN(onTrimmed, id, edge, isIn ? t.from : t.from + t.length, isIn ? t.from - from : 0);
      else if (off && !e.canceled) scheduleOnRN(goTo, isIn ? clip.at : clip.at + length - 0.001);
    },
  });
  const Arrow = isIn ? ChevronLeft : ChevronRight;
  return (
    <GestureDetector gesture={pan}>
      <Animated.View accessibilityLabel={off ? (isIn ? 'Go to the clip’s start' : 'Go to the clip’s end') : isIn ? 'Trim the start' : 'Trim the end'} style={[styles.grip, isIn ? { left: -GRIP_W } : { right: -GRIP_W }, place]}>
        <View style={[styles.gripPill, off ? { backgroundColor: colors.surfaceHigh } : isIn ? { borderTopRightRadius: 3 } : { borderTopLeftRadius: 3 }]}>
          {off ? (
            <Arrow size={18} color={colors.textDim} strokeWidth={2.2} />
          ) : (
            <>
              <View style={styles.rib} />
              <View style={styles.rib} />
              <View style={styles.rib} />
            </>
          )}
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  strip: { height: STRIP_H + GRIP_ROOM, overflow: 'hidden', userSelect: 'none' },
  slide: { position: 'absolute', left: 0, top: 0, width: 1, height: STRIP_H + GRIP_ROOM },
  touch: { position: 'absolute', left: 0, right: 0, top: 0, height: STRIP_H },
  line: { position: 'absolute', left: '50%', marginLeft: -1, top: 0, width: 2, height: STRIP_H, backgroundColor: colors.text, alignItems: 'center', boxShadow: '0 0 6px rgba(0,0,0,0.6)' },
  lineTop: { width: 10, height: 10, borderRadius: 5, marginTop: -4, backgroundColor: colors.text },
  block: { position: 'absolute', left: 0, top: 0, height: STRIP_H + GRIP_ROOM },
  body: { position: 'absolute', left: 0, right: 0, borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden' },
  edge: { position: 'absolute', left: 0, right: 0, borderRadius: 10, borderCurve: 'continuous', borderWidth: 2, borderColor: colors.accent },
  inside: { position: 'absolute', left: 0, width: 1, height: STRIP_H },
  tile: { position: 'absolute', left: 0, top: 0, width: TILE, height: STRIP_H, transformOrigin: '0% 50%' },
  fade: { position: 'absolute', top: 0, width: FADE_W, height: STRIP_H },
  number: { position: 'absolute', left: 7, top: 7, minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  numberText: { fontFamily: fonts.bold, fontSize: 11, lineHeight: 14, color: colors.accentText },
  grip: { position: 'absolute', top: STRIP_H, width: GRIP_W, height: GRIP_ROOM, touchAction: 'none' },
  gripPill: { width: GRIP_W, height: GRIP_H, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.accent, flexDirection: 'row', gap: 3, alignItems: 'center', justifyContent: 'center' },
  rib: { width: 2, height: 12, borderRadius: 1, backgroundColor: 'rgba(17,17,17,0.55)' },
});
