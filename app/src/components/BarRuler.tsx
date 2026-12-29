// Under the waveform: section names (tap one to go there) and bar numbers, as FL Studio counts them.
import { barStart, type Grid } from '@shared/bars';
import type { SongMarker } from '@shared/types';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { colors, fonts } from '@/theme';
import { Text, Touchable } from './primitives';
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

/** `part`: which part of the song is shown above it (waveView.ts). */
export function BarRuler({ grid, sections, duration, onSeek, part = WHOLE }: { grid: Grid | null; sections: SongMarker[]; duration: number; onSeek: (fraction: number) => void; part?: Part }) {
  const [width, setWidth] = useState(0);
  const named = sections.filter((s) => s.name && s.atMs / 1000 < duration);
  if (!duration || (!grid && !named.length)) return null;
  const span = part.to - part.from;
  const x = (seconds: number) => ((seconds / duration - part.from) / span) * width;
  const shown = grid && { ...grid, start: grid.start - part.from * duration };
  const size = web ? 10.5 : 11;
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ marginTop: 6, gap: 1 }}>
      {named.length ? (
        <View style={{ height: web ? 16 : 20 }}>
          {width
            ? named.map((s, i) => {
                // Zoomed in, the one you're in the middle of still says what it is.
                const left = Math.max(0, x(s.atMs / 1000));
                const room = Math.min(width, i + 1 < named.length ? x(named[i + 1]!.atMs / 1000) : width) - left;
                // Too narrow for even a few letters; its line is still on the waveform.
                if (room < 18) return null;
                return (
                  <Touchable
                    key={`${s.atMs}`}
                    onPress={() => onSeek(s.atMs / 1000 / duration)}
                    accessibilityLabel={`Go to ${s.name}`}
                    hitSlop={{ top: 4, bottom: 4 }}
                    style={{ position: 'absolute', left, width: room, height: '100%', paddingRight: 4, justifyContent: 'center' }}>
                    <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: size + 0.5, color: colors.textDim }}>
                      {s.name}
                    </Text>
                  </Touchable>
                );
              })
            : null}
        </View>
      ) : null}
      {shown ? (
        <View pointerEvents="none" style={{ height: 14 }}>
          {barsToShow(shown, duration * span, width, web ? 44 : 38).map((n) => {
            const left = (barStart(shown, n) / (duration * span)) * width;
            return left > width - 14 ? null : (
              <Text key={n} style={{ position: 'absolute', left, fontSize: size, lineHeight: 14, color: colors.textFaint, fontVariant: ['tabular-nums'] }}>
                {n}
              </Text>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
