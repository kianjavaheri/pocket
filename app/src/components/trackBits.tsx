// Small pieces of the track page: status, tempo/key, file info, A/B and loop controls.
import { autoStatus, parseKey, shortKey, STATUS_COLORS, TRACK_STATUSES, type Track, type TrackStatus, type TrackVersion } from '@shared/types';
import { ArrowLeftRight, Info, CircleDashed } from 'lucide-react-native';
import { Platform, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { api, ApiError } from '@/lib/api';
import { trackById, useLibrary } from '@/stores/library';
import { persistVersionPatch, usePlayer } from '@/stores/player';
import { type MenuDialog, ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';
import { Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');

export const statusLabel = (s: TrackStatus) => TRACK_STATUSES.find((x) => x.id === s)?.label ?? s;

/** Status colour toned toward the caption grey, for text in dense lists (still readable as a hue). */
export function statusInk(s: TrackStatus): string {
  const mix = (a: string, b: string, t: number) =>
    '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
  return mix(STATUS_COLORS[s], colors.textDim, 0.35);
}

// ---------------------------------------------------------------- status

export function StatusPill({ track, compact }: { track: Track; compact?: boolean }) {
  return (
    <Touchable onPress={() => openStatusPicker(track)} haptics accessibilityLabel={`Status: ${statusLabel(track.status)}`} hitSlop={6}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: compact ? 22 : 26, paddingHorizontal: compact ? 8 : 10, borderRadius: 13, backgroundColor: colors.surface }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: STATUS_COLORS[track.status] }} />
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11.5 : 12.5, color: '#B9B7B1' }}>{statusLabel(track.status)}</Text>
      </View>
    </Touchable>
  );
}

/** Statuses follow the version count until picked by hand; "Automatic" hands control back. */
export const openStatusPicker = (track: Track) => ui.menu(statusMenu(track));

export function statusMenu({ id, ...rest }: Track): MenuDialog {
  // As it is now: its tags may have changed in the menu this one opened from.
  const current = (): Track => trackById(id) ?? { id, ...rest };
  const set = async (status: TrackStatus | 'auto') => {
    const track = current();
    const optimistic: Track = status === 'auto' ? { ...track, status: autoStatus(track.versionCount), statusAuto: true } : { ...track, status, statusAuto: false };
    useLibrary.getState().upsertTrack(optimistic);
    try {
      useLibrary.getState().upsertTrack(await api.updateTrack(track.id, { status }));
    } catch (e) {
      useLibrary.getState().upsertTrack(track);
      report(e);
    }
  };
  const dot = (c: string) => <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c, margin: 5 }} />;
  const track = current();
  return {
    kind: 'actions',
    title: 'Status',
    actions: [
      {
        label: `Automatic · ${statusLabel(autoStatus(track.versionCount))}`,
        icon: <CircleDashed size={18} color={colors.textDim} strokeWidth={1.7} />,
        selected: track.statusAuto,
        onPress: () => void set('auto'),
      },
      ...TRACK_STATUSES.map((s, i) => ({
        label: s.label,
        icon: dot(STATUS_COLORS[s.id]),
        selected: !track.statusAuto && track.status === s.id,
        separatorBefore: i === 0,
        onPress: () => void set(s.id),
      })),
    ],
  };
}

// ---------------------------------------------------------------- tempo + key

export function tempoKeyText(v: TrackVersion | undefined | null) {
  return [v?.bpm ? `${v.bpm} BPM` : null, shortKey(v?.key)].filter(Boolean).join(' · ');
}

/** "140 BPM · F#m" — tap to correct. Renders nothing until something is known. */
export function TempoKey({ trackId, version, onChanged, style }: { trackId: string; version?: TrackVersion | null; onChanged?: (v: TrackVersion) => void; style?: object }) {
  const text = tempoKeyText(version);
  if (!version || !text) return null;
  return (
    <Touchable onPress={() => openTempoKeyMenu(trackId, version, onChanged)} accessibilityLabel={`${text}. Edit`} hitSlop={6}>
      <Text style={[{ fontSize: web ? 12.5 : 14, color: colors.textDim, fontVariant: ['tabular-nums'] }, style]}>{text}</Text>
    </Touchable>
  );
}

export function openTempoKeyMenu(trackId: string, v: TrackVersion, onChanged?: (v: TrackVersion) => void) {
  const save = async (patch: { bpm?: number | null; key?: string | null }) => {
    const next = await persistVersionPatch(trackId, v.id, patch);
    if (next) onChanged?.(next);
    else ui.toast('Could not save.');
  };
  ui.actions({
    title: tempoKeyText(v) || 'Tempo & key',
    subtitle: v.bpmManual || v.keyManual ? 'Edited by you' : 'Detected',
    actions: [
      {
        label: 'Edit BPM',
        onPress: async () => {
          const s = await ui.prompt({ title: 'BPM', initial: v.bpm ? String(v.bpm) : '', placeholder: 'e.g. 140', confirmLabel: 'Save', allowEmpty: true });
          if (s == null) return;
          const n = Number(s.replace(',', '.'));
          if (!s.trim()) return void save({ bpm: null });
          if (!(n >= 30 && n <= 300)) return ui.toast('BPM should be between 30 and 300.');
          void save({ bpm: Math.round(n * 10) / 10 });
        },
      },
      {
        label: 'Edit key',
        onPress: async () => {
          const s = await ui.prompt({ title: 'Key', initial: shortKey(v.key), placeholder: 'e.g. F#m, Bb, A minor', confirmLabel: 'Save', allowEmpty: true });
          if (s == null) return;
          if (!s.trim()) return void save({ key: null });
          const key = parseKey(s);
          if (!key) return ui.toast('Try something like F#m or Bb major.');
          void save({ key });
        },
      },
      ...(v.bpmManual || v.keyManual
        ? [{ label: 'Use detected values', separatorBefore: true, onPress: () => void save({ ...(v.bpmManual ? { bpm: null } : {}), ...(v.keyManual ? { key: null } : {}) }) }]
        : []),
    ],
  });
}

// ---------------------------------------------------------------- file info (loudness lives here)

export function InfoButton({ version, size = web ? 15 : 19 }: { version?: TrackVersion | null; size?: number }) {
  if (!version) return null;
  return (
    <Touchable onPress={() => openInfo(version)} accessibilityLabel="File info" hitSlop={8}>
      <Info size={size} color={colors.textDim} strokeWidth={1.7} />
    </Touchable>
  );
}

function openInfo(v: TrackVersion) {
  const ext = v.filename.includes('.') ? v.filename.split('.').pop()!.toUpperCase() : '';
  const fmt = [ext, v.sampleRate ? `${(v.sampleRate / 1000).toFixed(v.sampleRate % 1000 ? 1 : 0)} kHz` : null, v.channels ? (v.channels === 1 ? 'Mono' : v.channels === 2 ? 'Stereo' : `${v.channels} ch`) : null]
    .filter(Boolean)
    .join(' · ');
  const rows: [string, string][] = [
    ['Loudness', v.lufs != null ? `${v.lufs.toFixed(1)} LUFS` : v.analyzed ? '—' : 'Measuring…'],
    ['Peak', v.peakDb != null ? `${v.peakDb > 0 ? '+' : ''}${v.peakDb.toFixed(1)} dBFS` : '—'],
    ['Tempo', v.bpm ? `${v.bpm} BPM` : '—'],
    ['Key', v.key ?? '—'],
    ['Length', formatDuration(v.durationMs) || '—'],
    ['Format', fmt || '—'],
    ['Size', `${(v.sizeBytes / 1024 / 1024).toFixed(1)} MB`],
  ];
  ui.custom({
    title: v.filename,
    render: () => (
      <View style={{ paddingVertical: web ? 4 : 8, paddingHorizontal: web ? 4 : 0 }}>
        {rows.map(([k, val]) => (
          <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: web ? 6 : 10, borderBottomWidth: 0.5, borderBottomColor: colors.border }}>
            <Text variant="caption" style={{ fontSize: web ? 12.5 : 15 }}>
              {k}
            </Text>
            <Text style={{ fontSize: web ? 12.5 : 15, color: colors.text, fontVariant: ['tabular-nums'] }}>{val}</Text>
          </View>
        ))}
        {v.peakDb != null && v.peakDb > 0 ? (
          <Text variant="caption" style={{ marginTop: 10, fontSize: web ? 11.5 : 13 }}>
            Peaks above 0 dBFS may clip on export.
          </Text>
        ) : null}
      </View>
    ),
  });
}

// ---------------------------------------------------------------- A/B

/**
 * One small pill: "⇄ v3". Tap to hear the other version at the same playhead.
 * The partner is whichever version you came from (or the previous version to start).
 */
export function ABPill({ partner, onPress }: { partner?: TrackVersion; onPress: () => void }) {
  if (!partner) return null;
  return (
    <Touchable onPress={onPress} haptics accessibilityLabel={`Switch to version ${partner.versionNumber}`} hitSlop={8}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: web ? 20 : 24, paddingHorizontal: web ? 7 : 9, borderRadius: 12, backgroundColor: colors.surface }}>
        <ArrowLeftRight size={web ? 11 : 13} color={colors.textDim} strokeWidth={2} />
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11.5 : 12.5, color: '#B9B7B1' }}>v{partner.versionNumber}</Text>
      </View>
    </Touchable>
  );
}

// ---------------------------------------------------------------- loop

/** Default loop: 8 bars at the detected tempo (else 15 s) from the playhead. */
export function defaultLoop(trackId: string, position: number, duration: number, bpm?: number | null) {
  const len = Math.min(duration, bpm ? (8 * 4 * 60) / bpm : 15);
  const start = Math.max(0, Math.min(position, duration - len));
  return { trackId, start, end: start + len };
}

/** One continuous loop with a single arrowhead. */
function LoopIcon({ size, color, strokeWidth }: { size: number; color: string; strokeWidth: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9.5 6.5h6a5.5 5.5 0 0 1 0 11h-7a5.5 5.5 0 0 1-4.2-9" />
      <Path d="M12 4 9.5 6.5 12 9" />
    </Svg>
  );
}

export function LoopButton({ trackId, position, duration, bpm, size = web ? 15 : 19 }: { trackId: string; position: number; duration: number; bpm?: number | null; size?: number }) {
  const loop = usePlayer((s) => (s.loop?.trackId === trackId ? s.loop : null));
  const on = !!loop;
  return (
    <Touchable
      onPress={() => usePlayer.getState().setLoop(on || !duration ? null : defaultLoop(trackId, position, duration, bpm))}
      haptics
      accessibilityLabel={on ? 'Stop looping' : 'Loop a section'}
      hitSlop={8}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <LoopIcon size={size} color={on ? colors.accent : colors.textDim} strokeWidth={on ? 2.2 : 1.7} />
      {loop ? (
        <Text style={{ fontSize: web ? 11.5 : 12.5, color: colors.text, fontVariant: ['tabular-nums'] }}>
          {formatDuration(loop.start * 1000)}–{formatDuration(loop.end * 1000)}
        </Text>
      ) : null}
    </Touchable>
  );
}
