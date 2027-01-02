// Small pieces of the track page: status, tempo/key, file info, A/B and loop controls.
import { useContext } from 'react';
import { barAt, barStart, barText, gridOf, loopFrom, MAX_MARKER_NAME, NO_BARS, roundBpm, tempoOf, tidyMarkers } from '@shared/bars';
import { autoStatus, type BarInfo, parseKey, shortKey, STATUS_COLORS, TRACK_STATUSES, type Track, type TrackStatus, type TrackVersion, versionFile } from '@shared/types';
import { Info, MoveHorizontal, Plus, RotateCw, Scissors } from 'lucide-react-native';
import { ActivityIndicator, Platform, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { api, ApiError } from '@/lib/api';
import { modKey } from '@/lib/desktop';
import { isPhoneBrowser } from '@/lib/device';
import { fillBars } from '@/lib/fileBars';
import { trackById, useLibrary } from '@/stores/library';
import { keepVersion, persistVersionPatch, usePlayer } from '@/stores/player';
import { type MenuDialog, ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';
import { cancelBarOne, openBarOne, useBarOne } from './barOne';
import { useBarsShown } from './barsShown';
import { OnColor, SHADE, Text, Touchable, useToolInk } from './primitives';
import { StatusIcon } from './StatusIcon';
import { trimSilence, useTrimming } from './trimming';

const web = Platform.OS === 'web';
const altKey = modKey === '⌘' ? '⌥ Option' : 'Alt';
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
  const onColor = useContext(OnColor);
  return (
    <Touchable onPress={() => openStatusPicker(track)} haptics accessibilityLabel={`Status: ${statusLabel(track.status)}`} hint="Change the status" hitSlop={6}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: compact ? 22 : 26, paddingHorizontal: compact ? 8 : 10, borderRadius: 13, backgroundColor: onColor ? SHADE : colors.surface }}>
        <StatusIcon status={track.status} size={web ? 12 : 14} strokeWidth={2.2} />
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11.5 : 12.5, color: onColor ? colors.text : '#B9B7B1' }}>{statusLabel(track.status)}</Text>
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
    const optimistic: Track = status === 'auto' ? { ...track, status: autoStatus(track.versionCount, track.currentVersion?.durationMs), statusAuto: true } : { ...track, status, statusAuto: false };
    useLibrary.getState().upsertTrack(optimistic);
    try {
      useLibrary.getState().upsertTrack(await api.updateTrack(track.id, { status }));
    } catch (e) {
      useLibrary.getState().upsertTrack(track);
      report(e);
    }
  };
  const track = current();
  return {
    kind: 'actions',
    title: 'Status',
    actions: [
      {
        label: `Automatic · ${statusLabel(autoStatus(track.versionCount, track.currentVersion?.durationMs))}`,
        icon: <RotateCw size={17} color={colors.textDim} strokeWidth={1.8} />,
        selected: track.statusAuto,
        onPress: () => void set('auto'),
      },
      ...TRACK_STATUSES.map((s, i) => ({
        label: s.label,
        icon: <StatusIcon status={s.id} size={18} strokeWidth={1.8} />,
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
    <Touchable onPress={() => openTempoKeyMenu(trackId, version, onChanged)} accessibilityLabel={`${text}. Edit`} hint="Change the BPM and key" hitSlop={6}>
      <Text style={[{ fontSize: web ? 12.5 : 14, color: colors.textDim, fontVariant: ['tabular-nums'] }, style]}>{text}</Text>
    </Touchable>
  );
}

export function openTempoKeyMenu(trackId: string, v: TrackVersion, onChanged?: (v: TrackVersion) => void) {
  const save = async (patch: { bpm?: number | null; key?: string | null; bars?: BarInfo | null }) => {
    const next = await persistVersionPatch(trackId, v.id, patch);
    if (next) onChanged?.(next);
    else ui.toast('Could not save.');
    return next;
  };
  const bars = v.bars ?? NO_BARS;
  const saveBars = (patch: Partial<BarInfo>) => save({ bars: { ...bars, ...patch, manual: true } });
  const grid = gridOf(v);
  const player = usePlayer.getState();
  /** The playhead, if it's on this version. */
  const here = player.queue[player.index]?.version.id === v.id ? player.position : 0;
  const bpm = tempoOf(v);
  ui.actions({
    title: tempoKeyText(v) || 'Tempo & key',
    subtitle: v.bpmManual || v.keyManual ? 'Edited by you' : bars.bpm ? 'Tempo from the file' : 'Detected',
    actions: [
      {
        label: 'Edit BPM',
        onPress: async () => {
          const s = await ui.prompt({ title: 'BPM', initial: v.bpm ? String(v.bpm) : '', placeholder: 'e.g. 140', confirmLabel: 'Save', allowEmpty: true });
          if (s == null) return;
          const n = Number(s.replace(',', '.'));
          if (!s.trim()) return void save({ bpm: null });
          if (!(n >= 30 && n <= 300)) return ui.toast('BPM should be between 30 and 300.');
          void save({ bpm: roundBpm(n) });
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
      {
        label: grid ? 'Change where bar 1 starts' : 'Set where bar 1 starts',
        separatorBefore: true,
        onPress: async () => {
          if (!bpm) return ui.toast('Set the BPM first.');
          // On the waveform, when that's there.
          if (useBarOne.getState().shown === v.id) return openBarOne(v);
          const n = await askStart(bars.startMs != null ? bars.startMs / 1000 : 0);
          if (n === null) return;
          void saveBars({ startMs: Math.round(n * 1000) });
        },
      },
      {
        label: `Number the bar at ${formatDuration(here * 1000) || '0:00'}`,
        onPress: async () => {
          if (!bpm) return ui.toast('Set the BPM first.');
          const s = await ui.prompt({ title: 'This bar is number', initial: String(grid ? barAt(grid, here) : 1), placeholder: 'As FL Studio shows it', confirmLabel: 'Save', numeric: true });
          if (s == null) return;
          const n = Number(s);
          if (!Number.isInteger(n) || n < 1 || n > 9999) return ui.toast('Try a bar number, like 33.');
          // With bars in place already, only the count changes: the lines stay where they are.
          const at = grid ? barStart(grid, barAt(grid, here)) : here;
          void saveBars({ startMs: Math.round((at - ((n - 1) * bars.beats * 60) / bpm) * 1000) });
        },
      },
      {
        label: `Beats in a bar: ${bars.beats}`,
        onPress: async () => {
          const s = await ui.prompt({ title: 'Beats in a bar', initial: String(bars.beats), placeholder: '4, or 3 for 3/4', confirmLabel: 'Save' });
          if (s == null) return;
          const n = Number(s.replace(',', '.'));
          if (!(n >= 1 && n <= 32)) return ui.toast('Try something like 4 or 3.');
          void saveBars({ beats: n });
        },
      },
      {
        label: `Add a section at ${grid ? barText(grid, here) : formatDuration(here * 1000) || '0:00'}`,
        onPress: async () => {
          const name = (await ui.prompt({ title: 'Section name', placeholder: 'e.g. Verse, Drop', confirmLabel: 'Add' }))?.trim();
          if (!name) return;
          const at = Math.max(0, grid ? barStart(grid, barAt(grid, here)) : here);
          void saveBars({ markers: tidyMarkers([...bars.markers, { atMs: Math.round(at * 1000), name: name.slice(0, MAX_MARKER_NAME) }]) });
        },
      },
      ...(bars.markers.length ? [{ label: 'Edit sections', onPress: () => openSections(v, bars, saveBars) }] : []),
      ...(bars.manual
        ? [
            {
              label: 'Undo my bars and sections',
              separatorBefore: true,
              onPress: async () => {
                const next = await save({ bars: null });
                const read = next && (await fillBars(trackId, next));
                if (!read) return;
                keepVersion(trackId, read);
                onChanged?.(read);
              },
            },
          ]
        : []),
      ...(v.bpmManual || v.keyManual
        ? [{ label: 'Use detected values', separatorBefore: true, onPress: () => void save({ ...(v.bpmManual ? { bpm: null } : {}), ...(v.keyManual ? { key: null } : {}) }) }]
        : []),
    ],
  });
}

/** Rename or remove a section. */
function openSections(v: TrackVersion, bars: BarInfo, save: (patch: Partial<BarInfo>) => unknown) {
  const grid = gridOf(v);
  ui.actions({
    title: 'Sections',
    actions: bars.markers.map((m) => ({
      label: `${m.name || 'No name'} · ${grid ? barText(grid, m.atMs / 1000) : formatDuration(m.atMs) || '0:00'}`,
      onPress: async () => {
        const name = await ui.prompt({ title: 'Section name', initial: m.name, placeholder: 'Leave empty to remove it', confirmLabel: 'Save', allowEmpty: true });
        if (name == null || name.trim() === m.name) return;
        const rest = bars.markers.filter((x) => x !== m);
        void save({ markers: name.trim() ? tidyMarkers([...rest, { ...m, name: name.trim().slice(0, MAX_MARKER_NAME) }]) : rest });
      },
    })),
  });
}

// ---------------------------------------------------------------- file info (loudness lives here)

export function InfoButton({ track, version, size = web ? 15 : 19 }: { track: Track; version?: TrackVersion | null; size?: number }) {
  const ink = useToolInk();
  if (!version) return null;
  return (
    <Touchable onPress={() => openInfo(track, version)} accessibilityLabel="File info" hitSlop={8}>
      <Info size={size} color={ink} strokeWidth={1.9} />
    </Touchable>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
function openInfo(t: Track, v: TrackVersion) {
  const ext = v.filename.includes('.') ? v.filename.split('.').pop()!.toUpperCase() : '';
  const fmt = [ext, v.sampleRate ? `${(v.sampleRate / 1000).toFixed(v.sampleRate % 1000 ? 1 : 0)} kHz` : null, v.channels ? (v.channels === 1 ? 'Mono' : v.channels === 2 ? 'Stereo' : `${v.channels} ch`) : null]
    .filter(Boolean)
    .join(' · ');
  const rows: [string, string][] = [
    ...(v.name ? [['File', v.filename] as [string, string]] : []),
    ['Loudness', v.lufs != null ? `${v.lufs.toFixed(1)} LUFS` : v.analyzed ? '—' : 'Measuring…'],
    ['Peak', v.peakDb != null ? `${v.peakDb > 0 ? '+' : ''}${v.peakDb.toFixed(1)} dBFS` : '—'],
    ['Tempo', v.bpm ? `${v.bpm} BPM` : '—'],
    ['Key', v.key ?? '—'],
    ['Length', formatDuration(v.durationMs) || '—'],
    ['Format', fmt || '—'],
    ['Size', `${(v.sizeBytes / 1024 / 1024).toFixed(1)} MB`],
    ['Song added', day(t.createdAt)],
    ...(day(v.createdAt) === day(t.createdAt) ? [] : [[`Version ${v.versionNumber} added`, day(v.createdAt)] as [string, string]]),
  ];
  ui.custom({
    title: versionFile(v),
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

// ---------------------------------------------------------------- loop

/** Default loop: 8 whole bars from the one the playhead is in. Without known bars, that long at the detected tempo (else 15 s) from the playhead. */
function defaultLoop(trackId: string, position: number, duration: number, version?: TrackVersion | null) {
  const grid = gridOf(version);
  const bars = grid && loopFrom(grid, position, duration);
  if (bars) return { trackId, ...bars };
  const bpm = version?.bpm;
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

/** Bar lines on the waveform, on or off. Isn't there when the bars aren't known (AddBarsButton). */
export function BarsButton({ version, size = web ? 16 : 19 }: { version?: TrackVersion | null; size?: number }) {
  const { on, toggle } = useBarsShown();
  const ink = useToolInk();
  if (!gridOf(version)) return null;
  const color = on ? colors.on : ink;
  return (
    <Touchable
      // iPhone: no room for MoveBarsButton there.
      onLongPress={web ? undefined : () => version && openBarOne(version)}
      onPress={toggle}
      haptics
      accessibilityLabel={on ? 'Hide bar lines' : 'Show bar lines'}
      accessibilityState={{ selected: on }}
      hint={on ? 'Hide the bar lines and numbers' : 'Show the bar lines and numbers'}
      hitSlop={8}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {/* A ruler, like the one with the bar numbers over a playlist. */}
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={on ? 2.2 : 1.9} strokeLinecap="round">
        <Path d="M2.5 6h19M4 6v13M12 6v13M20 6v13M8 6v6M16 6v6" />
      </Svg>
      {web && !isPhoneBrowser ? <Text style={{ fontFamily: fonts.medium, fontSize: 12, color }}>Bars</Text> : null}
    </Touchable>
  );
}

/** Beside it: puts bar 1 somewhere else. */
export function MoveBarsButton({ version, size = web ? 16 : 19 }: { version?: TrackVersion | null; size?: number }) {
  const on = useBarsShown((s) => s.on);
  const busy = useBarOne((s) => !!s.id && s.id === version?.id);
  const ink = useToolInk();
  if (!version || !on || !gridOf(version)) return null;
  return (
    <Touchable onPress={() => (busy ? cancelBarOne() : openBarOne(version))} haptics accessibilityLabel="Change where the bars start" accessibilityState={{ selected: busy }} hitSlop={8}>
      <MoveHorizontal size={size} color={busy ? colors.on : ink} strokeWidth={1.9} />
    </Touchable>
  );
}

/** For a file that doesn't say where its bars are: that's set on the waveform, and then BarsButton takes its place. */
export function AddBarsButton({ trackId, version, onChanged }: { trackId: string; version?: TrackVersion | null; onChanged?: (v: TrackVersion) => void }) {
  const ink = useToolInk();
  if (!version || gridOf(version)) return null;
  return (
    <Touchable onPress={() => void addBars(trackId, version, onChanged)} accessibilityLabel="Add bars" hint="This file doesn’t say where its bars are. Say where bar 1 starts to see them" hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Plus size={15} color={ink} strokeWidth={2} />
      <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: ink }}>Add bars</Text>
    </Touchable>
  );
}

async function addBars(trackId: string, version: TrackVersion, onChanged?: (v: TrackVersion) => void) {
  const save = async (patch: Parameters<typeof persistVersionPatch>[2]) => {
    const next = await persistVersionPatch(trackId, version.id, patch);
    if (next) onChanged?.(next);
    else ui.toast('Could not save.');
    return next;
  };
  let v = version;
  if (!tempoOf(v)) {
    const bpm = await askBpm('');
    const next = bpm && (await save({ bpm }));
    if (!next) return;
    v = next;
  }
  openBarOne(v);
}

/** Null: nothing (usable) was typed. */
async function askBpm(initial: string): Promise<number | null> {
  const s = await ui.prompt({ title: 'BPM', initial, placeholder: 'e.g. 140', confirmLabel: 'Save' });
  if (s == null) return null;
  const n = Number(s.replace(',', '.'));
  if (n >= 30 && n <= 300) return roundBpm(n);
  ui.toast('BPM should be between 30 and 300.');
  return null;
}
/** In seconds. */
async function askStart(initial: number): Promise<number | null> {
  const s = await ui.prompt({ title: 'Bar 1 starts at (seconds)', initial: String(initial), placeholder: '0 if the song starts right away', confirmLabel: 'Save' });
  if (s == null) return null;
  const n = Number(s.replace(',', '.'));
  if (s.trim() && Math.abs(n) <= 3600) return n;
  ui.toast('Try a number of seconds, like 0 or 1.25.');
  return null;
}

/** Cuts the silence off the start and end of what's shown, as a new version. */
export function TrimButton({ track, version, size = web ? 15 : 19 }: { track: Track; version?: TrackVersion | null; size?: number }) {
  const busy = useTrimming((s) => s.id === track.id);
  const ink = useToolInk();
  if (!version) return null;
  return (
    <Touchable
      onPress={() => void trimSilence(track, version)}
      disabled={busy}
      haptics
      accessibilityLabel={busy ? 'Trimming…' : 'Trim silence'}
      hint={busy ? 'Trimming…' : 'Cut the silence off the start and end. The original stays'}
      hitSlop={8}
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {busy ? <ActivityIndicator size="small" color={colors.textDim} style={{ transform: [{ scale: size / 22 }] }} /> : <Scissors size={size} color={ink} strokeWidth={1.9} />}
    </Touchable>
  );
}

export function LoopButton({ trackId, position, duration, version, size = web ? 15 : 19 }: { trackId: string; position: number; duration: number; version?: TrackVersion | null; size?: number }) {
  const loop = usePlayer((s) => (s.loop?.trackId === trackId ? s.loop : null));
  const grid = gridOf(version);
  const barsOn = useBarsShown((s) => s.on);
  const on = !!loop;
  const ink = useToolInk();
  /** The ends go from bar to bar. */
  const snaps = !!grid && barsOn && web && !isPhoneBrowser;
  return (
    <Touchable
      onPress={() => usePlayer.getState().setLoop(on || !duration ? null : defaultLoop(trackId, position, duration, version))}
      haptics
      accessibilityLabel={on ? 'Stop looping' : 'Loop a section'}
      hint={`${on ? 'Stop looping' : 'Loop a section'}${snaps ? `. Its ends go from bar to bar. Hold ${altKey} while you drag one to put it anywhere` : ''}`}
      hitSlop={8}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <LoopIcon size={size} color={on ? colors.accent : ink} strokeWidth={on ? 2.2 : 1.9} />
      {loop ? (
        <Text style={{ fontSize: web ? 12 : 12.5, color: colors.text, fontVariant: ['tabular-nums'] }}>
          {grid && barsOn ? barText(grid, loop.start, loop.end) : `${formatDuration(loop.start * 1000)}–${formatDuration(loop.end * 1000)}`}
        </Text>
      ) : null}
    </Touchable>
  );
}
