// A small version of the page a link opens (api/src/sharePage.ts), as it looks with what's switched on now.
import { Download } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { colors, fonts, formatDuration } from '@/theme';
import { Cover } from './Cover';
import { over, useCoverColor } from './desktop/coverColor';
import { Text } from './primitives';

const web = Platform.OS === 'web';
const BAR = 2;
const GAP = 2;
const WAVE_H = 34;
/** How far the song is in the picture. */
const HEARD = 0.3;
const NOTE = '#F2B880';

export type Preview = {
  title: string;
  /** Whose cover it has. */
  cover: { title: string; coverUrl: string | null };
  /** Under the title. */
  line: string;
  peaks: number[] | null;
  durationMs: number | null;
  /** What's written on it, when they see that: where (0 to 1), and the first one. */
  notes: { at: number[]; first: { time: string; body: string } | null };
  /** A collection's first songs. */
  songs: { title: string; version: string | null }[];
  download: boolean;
  comments: boolean;
};

export function SharePreview({ p }: { p: Preview }) {
  const color = useCoverColor(p.cover) ?? '#3A3A3F';
  return (
    <View aria-hidden pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.page}>
      <View style={[styles.top, { backgroundImage: `linear-gradient(${over(color, 0.7)}, ${over(color, 0.42)})` } as object]} />
      <View style={{ gap: 25 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <Cover title={p.cover.title} url={p.cover.coverUrl} size={44} radius={7} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.title}>
              {p.title}
            </Text>
            <Text numberOfLines={1} style={styles.line}>
              {p.line}
            </Text>
          </View>
          {p.download ? (
            <View style={styles.box}>
              <Download size={12} color={colors.text} strokeWidth={2.1} />
              <Text style={styles.small}>Download</Text>
            </View>
          ) : null}
        </View>
        <Wave peaks={p.peaks} marks={p.notes.at} />
        <View style={{ gap: 6, marginTop: -13 }}>
          {p.songs.map((s, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={[styles.small, { color: 'rgba(255,255,255,0.5)' }]}>{i + 1}</Text>
              <Text numberOfLines={1} style={[styles.small, { flexShrink: 1 }]}>
                {s.title}
              </Text>
              {s.version ? <Text style={[styles.small, { color: 'rgba(255,255,255,0.6)' }]}>{s.version}</Text> : null}
            </View>
          ))}
          {p.notes.first && !p.songs.length ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={[styles.small, { fontFamily: fonts.semibold, color: NOTE }]}>{p.notes.first.time}</Text>
              <Text numberOfLines={1} style={[styles.small, { flex: 1 }]}>
                {p.notes.first.body}
              </Text>
            </View>
          ) : null}
          {p.comments ? (
            <View style={[styles.box, { height: 26, borderRadius: 7, backgroundColor: colors.surface }]}>
              <Text numberOfLines={1} style={[styles.small, { color: 'rgba(255,255,255,0.55)' }]}>{`Leave a comment at ${formatDuration((p.durationMs ?? 180_000) * HEARD)}`}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function Wave({ peaks, marks }: { peaks: number[] | null; marks: number[] }) {
  const [width, setWidth] = useState(0);
  const n = Math.floor((width + GAP) / (BAR + GAP));
  const bars = Array.from({ length: Math.max(0, n) }, (_, i) => {
    if (!peaks?.length) return 0.08;
    const part = peaks.slice(Math.floor((i / n) * peaks.length), Math.max(Math.floor((i / n) * peaks.length) + 1, Math.floor(((i + 1) / n) * peaks.length)));
    return Math.max(...part);
  });
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={styles.wave}>
      {bars.map((h, i) => (
        <View key={i} style={{ width: BAR, height: Math.max(2, h * WAVE_H), borderRadius: 1, backgroundColor: i / n < HEARD ? '#F2EFE6' : 'rgba(255,255,255,0.24)' }} />
      ))}
      {marks.map((at, i) => (
        <View key={i} style={[styles.mark, { left: `${at * 100}%` }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // As high whatever is on, so nothing under it moves.
  page: { height: 188, backgroundColor: colors.bg, borderRadius: web ? 9 : 12, borderCurve: 'continuous', padding: 13, overflow: 'hidden' },
  top: { position: 'absolute', top: 0, left: 0, right: 0, height: 70 },
  title: { fontFamily: fonts.semibold, fontSize: 14, color: colors.text },
  line: { fontSize: 11.5, color: 'rgba(255,255,255,0.72)', marginTop: 1 },
  small: { fontSize: 11.5, lineHeight: 15, color: colors.text },
  box: { height: 24, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.24)' },
  wave: { height: WAVE_H, flexDirection: 'row', alignItems: 'center', gap: GAP },
  mark: { position: 'absolute', top: -8, width: 5, height: 5, marginLeft: -2.5, borderRadius: 2.5, backgroundColor: NOTE },
});
