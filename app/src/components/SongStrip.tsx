// To-do and Comments: a song with its waveform, and on that where things were written. What was written goes under it.
import { barText, gridOf } from '@shared/bars';
import { type Note, type Track, type TrackVersion } from '@shared/types';
import { Pause, Play } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, type GestureResponderEvent, Platform, StyleSheet, View } from 'react-native';

import { api } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { waveSlots } from '@/lib/waveSlots';
import { trackById } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration, monogram } from '@/theme';
import { Cover } from './Cover';
import { useGlide } from './glide';
import { hearAt, openSong } from './noteJump';
import { Text, Touchable } from './primitives';
import { useSeekStyle } from './seekStyle';
import { Bars, LINE_H, Waveform } from './Waveform';

const web = Platform.OS === 'web';
/** A mouse: things can wait until they're pointed at. */
export const pointer = web && !isPhoneBrowser;
/** Of notes and to-dos, as everywhere. */
export const NOTE_COLOR = '#F2B880';
const WAVE_H = web ? 36 : 40;

export interface StripMark {
  id: string;
  atMs: number;
  /** It's been done. */
  done?: boolean;
  /** Who wrote it: their letter under the waveform, not a dot above it. */
  name?: string;
}

/** `lit`: the mark of what's pointed at. */
export function SongStrip({ track, caption, marks, lit, first, children }: { track: Track; caption: ReactNode; marks: StripMark[]; lit?: string | null; first?: boolean; children: ReactNode }) {
  const on = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const heard = usePlayer((s) => (s.queue[s.index]?.trackId === track.id ? s.queue[s.index]!.version : null));
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);
  const buffering = usePlayer((s) => s.buffering && s.queue[s.index]?.trackId === track.id);
  const version = heard ?? track.currentVersion;
  const ms = version?.durationMs ?? 0;
  const faces = marks.some((m) => m.name);
  const press = () => (on ? usePlayer.getState().toggle() : track.currentVersion ? hearAt(track, 0, track.currentVersion) : ui.toast('This song has no file.'));
  return (
    <View style={[styles.strip, first && styles.first]}>
      <View style={styles.head}>
        <Touchable onPress={() => openSong(track)} hint="Open the song" accessibilityLabel={`Open ${track.title}`} style={styles.song}>
          <Cover title={track.title} url={track.coverUrl} size={44} radius={7} />
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.title}>
              {track.title}
            </Text>
            <Text numberOfLines={1} style={styles.caption}>
              {caption}
            </Text>
          </View>
        </Touchable>
        <Touchable onPress={press} haptics hitSlop={6} accessibilityLabel={`${playing ? 'Pause' : 'Play'} ${track.title}`} hint={playing ? 'Pause' : 'Play'} style={styles.play}>
          {buffering && !playing ? (
            <ActivityIndicator size="small" color={colors.accentText} />
          ) : playing ? (
            <Pause size={web ? 13 : 15} color={colors.accentText} fill={colors.accentText} />
          ) : (
            <Play size={web ? 13 : 15} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 2 }} />
          )}
        </Touchable>
      </View>
      {marks.length && version && ms ? (
        <Wave track={track} version={version} on={on} faces={faces}>
          {marks.filter((m) => m.atMs <= ms).map((m) => {
            const left = `${(m.atMs / ms) * 100}%` as const;
            const grow = [m.id === lit && { transform: [{ scale: m.name ? 1.25 : 1.7 }], zIndex: 1 }, styles.grow as object];
            return m.name ? <Face key={m.id} name={m.name} size={20} style={[styles.face, { left }, ...grow]} /> : <View key={m.id} style={[styles.dot, { left }, m.done && { backgroundColor: colors.textFaint }, ...grow]} />;
          })}
        </Wave>
      ) : (
        <View style={{ height: 8 }} />
      )}
      {children}
    </View>
  );
}

/** A tap goes there. (Not a drag: the page has to scroll under a finger.) The moving part is only there for the song that's on. */
function Wave({ track, version, on, faces, children }: { track: Track; version: TrackVersion; on: boolean; faces: boolean; children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const line = useSeekStyle((s) => s.style === 'line');
  const height = line ? LINE_H : WAVE_H;
  const { pitch, slots } = useMemo(() => waveSlots(version.peaks, width), [version.peaks, width]);
  const go = (e: GestureResponderEvent) => {
    const x = web ? (e.nativeEvent as unknown as MouseEvent).clientX - (e.currentTarget as unknown as HTMLElement).getBoundingClientRect().left : e.nativeEvent.locationX;
    if (width) hearAt(track, Math.min(1, Math.max(0, x / width)) * (version.durationMs ?? 0), version);
  };
  return (
    <Touchable onPress={go} hint="" accessibilityLabel={`Waveform of ${track.title}`} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[{ height }, faces ? styles.overFaces : styles.underDots]}>
      <View pointerEvents="none" style={{ height }}>
        {!width ? null : on ? <Live version={version} width={width} height={height} /> : line ? <View style={styles.line} /> : <Bars slots={slots} pitch={pitch} width={width} height={height} />}
        {width ? children : null}
      </View>
    </Touchable>
  );
}

function Live({ version, width, height }: { version: TrackVersion; width: number; height: number }) {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration) || (version.durationMs ?? 0) / 1000;
  const running = usePlayer((s) => s.playing && !s.buffering);
  const until = usePlayer((s) => (s.loop && s.loop.trackId === s.queue[s.index]?.trackId ? s.loop.end : undefined));
  const at = useGlide({ position, duration, running, until });
  return <Waveform peaks={version.peaks} at={at} height={height} wide={width} />;
}

/** Someone's first letter, in their color. */
export function Face({ name, size, style }: { name: string; size: number; style?: object }) {
  const { letter, tint } = monogram(name);
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Text maxFontSizeMultiplier={1} style={{ fontFamily: fonts.semibold, fontSize: size * 0.46, lineHeight: size * 0.62, color: '#0D0D0F' }}>
        {letter}
      </Text>
    </View>
  );
}

export const isOlder = (n: Note, track: Track) => !!n.versionId && n.versionId !== track.currentVersion?.id;

/** Notes belong to the version they were made on: the ones that aren't the newest have to be looked up. Undefined: not known (yet). */
export function useNoteVersions(notes: Note[]) {
  const [found, setFound] = useState<Record<string, TrackVersion[]>>({});
  const versionOf = (n: Note): TrackVersion | undefined => {
    const now = trackById(n.trackId)?.currentVersion ?? undefined;
    return !n.versionId || n.versionId === now?.id ? now : found[n.trackId]?.find((v) => v.id === n.versionId);
  };
  const need = [...new Set(notes.filter((n) => n.versionId && !versionOf(n) && !found[n.trackId]).map((n) => n.trackId))].join(' ');
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const id of need ? need.split(' ') : []) {
        const list = await api.versions(id).catch(() => null);
        if (!alive) return;
        if (list) setFound((p) => ({ ...p, [id]: list }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [need]);
  return versionOf;
}

/** "bar 29", or "1:44". Empty when it's about the whole song. */
export function whereText(n: Note, version: TrackVersion | undefined) {
  if (n.general) return '';
  const grid = gridOf(version);
  if (grid) return barText(grid, n.atMs / 1000, n.endMs != null ? n.endMs / 1000 : null);
  return n.endMs != null ? `${formatDuration(n.atMs)}–${formatDuration(n.endMs)}` : formatDuration(n.atMs);
}

/** From where it's about, on the version it's about. */
export function hearNote(track: Track, n: Note, version: TrackVersion | undefined) {
  if (n.general) return openSong(track);
  const v = version ?? track.currentVersion;
  if (!v) return ui.toast('This song has no file.');
  hearAt(track, n.atMs, v);
}

/** Of both pages, and of what's in them. */
export const stripStyles = StyleSheet.create({
  page: { padding: 36, paddingTop: 28, maxWidth: 900, width: '100%', alignSelf: 'center' },
  phonePage: { padding: 16, paddingTop: 20, width: '100%' },
  row: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: -10, paddingHorizontal: 10, borderRadius: 8 },
  pointed: { backgroundColor: 'rgba(255,255,255,0.035)' },
  body: { fontSize: web ? 13.5 : 15, lineHeight: web ? 19 : 21, color: colors.text },
  where: { fontFamily: fonts.semibold, fontSize: web ? 12.5 : 14, color: NOTE_COLOR, fontVariant: ['tabular-nums'] },
});

const styles = StyleSheet.create({
  strip: { paddingVertical: web ? 22 : 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  first: { borderTopWidth: 0, paddingTop: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  song: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 13 },
  title: { fontFamily: fonts.semibold, fontSize: web ? 15.5 : 17, letterSpacing: -0.2, color: colors.text },
  caption: { fontSize: web ? 12.5 : 14, color: colors.textDim, marginTop: 1 },
  play: { width: web ? 30 : 36, height: web ? 30 : 36, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  underDots: { marginTop: 24, marginBottom: 12 },
  overFaces: { marginTop: 16, marginBottom: 24 },
  line: { position: 'absolute', left: 0, right: 0, top: LINE_H / 2 - 2, height: 4, borderRadius: 2, backgroundColor: '#3A3936' },
  dot: { position: 'absolute', top: -11, width: 7, height: 7, marginLeft: -3.5, borderRadius: 3.5, backgroundColor: NOTE_COLOR },
  // The page's color around it, so that two that overlap stay two.
  face: { position: 'absolute', bottom: -14, marginLeft: -12, width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.bg },
  grow: (web ? { transitionProperty: 'transform', transitionDuration: '120ms' } : {}) as object,
});
