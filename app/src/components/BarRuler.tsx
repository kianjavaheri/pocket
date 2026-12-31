// Under the waveform: markers and section names (tap one to go there) and bar numbers, as FL Studio counts them.
import { barStart, type Grid } from '@shared/bars';
import type { SongMarker } from '@shared/types';
import { useContext, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { isTouchBrowser } from '@/lib/device';
import { colors, fonts } from '@/theme';
import { OnColor, Text, Touchable, useToolInk } from './primitives';
import { type Part, WHOLE } from './waveView';

const web = Platform.OS === 'web';
const STEPS = [1, 2, 4, 8, 16, 32, 64, 128, 256];

/** Every how many bars there's one to draw, so they stay `gap` points apart. */
export const barStep = (grid: Grid, duration: number, width: number, gap: number) =>
  duration > 0 && width > 0 ? STEPS.find((s) => (s * grid.bar * width) / duration >= gap) : undefined;

/** Bar numbers to draw, thinned out: 1, 5, 9… */
export function barsToShow(grid: Grid, duration: number, width: number, gap: number): number[] {
  const step = barStep(grid, duration, width, gap);
  if (!step) return [];
  const first = Math.ceil((-grid.start - 0.001) / grid.bar / step) * step + 1;
  const out: number[] = [];
  for (let n = first; barStart(grid, n) <= duration; n += step) out.push(n);
  return out;
}

/** What can be done with a marker: its page knows how to save it. Times are in ms, as shown. */
export interface MarkerTools {
  /** Where it would land: on a bar line, unless it's `free`. */
  snap: (atMs: number, free: boolean) => number;
  move: (m: SongMarker, atMs: number) => void;
  menu: (m: SongMarker) => void;
}

const NAMES_H = web ? 18 : 22;
const NUMBERS_H = 14;
const [ABOVE, BETWEEN] = [6, 2];
const namedIn = (sections: SongMarker[], duration: number) => sections.filter((s) => s.name && s.atMs / 1000 < duration);
/** How tall it is. */
export function rulerHeight(grid: Grid | null, sections: SongMarker[], duration: number): number {
  const names = namedIn(sections, duration).length > 0;
  if (!duration || (!grid && !names)) return 0;
  return ABOVE + (names ? NAMES_H : 0) + (names && grid ? BETWEEN : 0) + (grid ? NUMBERS_H : 0);
}

/** `part`: which part of the song is drawn above it (waveView.ts). */
export function BarRuler({ grid, sections, duration, onSeek, part = WHOLE, tools, wide }: { grid: Grid | null; sections: SongMarker[]; duration: number; onSeek: (fraction: number) => void; part?: Part; tools?: MarkerTools; /** Its width, where that's known: measuring it takes a frame. */ wide?: number }) {
  const [measured, setWidth] = useState(0);
  const width = wide || measured;
  const tinted = useContext(OnColor);
  const named = namedIn(sections, duration);
  if (!duration || (!grid && !named.length)) return null;
  const span = part.to - part.from;
  const x = (seconds: number) => ((seconds / duration - part.from) / span) * width;
  const shown = grid && { ...grid, start: grid.start - part.from * duration };
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ marginTop: ABOVE, gap: BETWEEN }}>
      {named.length ? (
        <View style={{ height: NAMES_H }}>
          {width
            ? named.map((s, i) => {
                // Zoomed in, the one you're in the middle of still says what it is.
                const at = x(s.atMs / 1000);
                const left = Math.max(0, at);
                const room = Math.min(width, i + 1 < named.length ? x(named[i + 1]!.atMs / 1000) : width) - left;
                // Too narrow for even a few letters; its line is still on the waveform.
                if (room < 18) return null;
                return <Label key={`${s.atMs} ${s.name}`} marker={s} left={left} hidden={left - at} room={room} perMs={width / span / duration / 1000} end={duration * 1000} onPress={() => onSeek(s.atMs / 1000 / duration)} tools={tools} />;
              })
            : null}
        </View>
      ) : null}
      {shown ? (
        <View pointerEvents="none" style={{ height: NUMBERS_H }}>
          {barsToShow(shown, duration * span, width, web ? 44 : 38).map((n) => {
            const left = (barStart(shown, n) / (duration * span)) * width;
            return left > width - 14 ? null : (
              <Text key={n} style={{ position: 'absolute', left, fontSize: web ? 10.5 : 11, lineHeight: 14, color: tinted ? 'rgba(255,255,255,0.66)' : colors.textDim, fontVariant: ['tabular-nums'] }}>
                {n}
              </Text>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** A marker's name. Press it to go there, drag it to move it, right-click (or hold) for the rest. */
function Label({ marker, left, hidden, room, perMs, end, onPress, tools }: { marker: SongMarker; left: number; /** This much of it is out of sight on the left. */ hidden: number; room: number; perMs: number; end: number; onPress: () => void; tools?: MarkerTools }) {
  const tinted = useContext(OnColor);
  const ink = useToolInk();
  const [to, setTo] = useState<number | null>(null);
  const dragged = useRef(false);
  const mouse = web && !isTouchBrowser && !!tools;

  const down = (e: PointerEvent) => {
    dragged.current = false;
    if (e.button !== 0 || !tools) return;
    e.preventDefault();
    const x0 = e.clientX;
    let last = marker.atMs;
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.abs(m.clientX - x0) < 4) return;
      dragged.current = true;
      last = tools.snap(Math.min(end - 1, Math.max(0, marker.atMs + (m.clientX - x0) / perMs)), m.altKey);
      setTo(last);
    };
    const done = (u: Event) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      setTo(null);
      if (dragged.current && u.type === 'pointerup' && last !== marker.atMs) tools.move(marker, last);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  };
  const by = to === null ? 0 : (to - marker.atMs) * perMs + hidden;
  return (
    <View
      {...(web
        ? ({
            onPointerDown: mouse ? down : undefined,
            onContextMenu: (e: MouseEvent) => {
              if (!tools) return;
              e.preventDefault();
              tools.menu(marker);
            },
          } as object)
        : null)}
      style={{ position: 'absolute', left: left + by, maxWidth: to === null ? room - 3 : 240, height: '100%', zIndex: to === null ? 0 : 2 }}>
      {to === null ? null : <View pointerEvents="none" style={{ position: 'absolute', left: -1, bottom: '100%', width: 1.5, height: 104, backgroundColor: colors.on }} />}
      <Touchable
        onPress={() => (dragged.current ? undefined : onPress())}
        onLongPress={tools && !mouse ? () => tools.menu(marker) : undefined}
        accessibilityLabel={`Go to ${marker.name}`}
        hint={to !== null ? '' : mouse ? `Go to ${marker.name}. Drag to move it, right-click to rename or delete it` : undefined}
        hitSlop={{ top: 4, bottom: 4 }}
        style={{ height: '100%', justifyContent: 'center', paddingHorizontal: 6, borderRadius: 5, backgroundColor: to !== null ? colors.on : tinted ? 'rgba(255,255,255,0.13)' : colors.surfaceHigh }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 11 : 11.5, color: to !== null ? colors.accentText : ink }}>
          {marker.name}
        </Text>
      </Touchable>
    </View>
  );
}
