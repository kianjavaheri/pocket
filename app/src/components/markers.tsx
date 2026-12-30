// Markers on the waveform: Verse 1, Chorus, Drop… They're the sections of a version (`bars.markers`), so FL Studio's own
// playlist markers are the same thing, and switching versions keeps to them.
import { barText, type Grid, mapTime, MAX_MARKER_NAME, NO_BARS, tidyMarkers, type Timed } from '@shared/bars';
import { type SongMarker, type TrackVersion, versionTag } from '@shared/types';
import { Bookmark, Pencil, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { persistVersionPatch } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';
import { Button, Field, Text, Touchable, useToolInk } from './primitives';

const web = Platform.OS === 'web';

/** The song's version they're on. */
export interface Marked {
  trackId: string;
  version: TrackVersion;
  onChanged: (v: TrackVersion) => void;
  /** To count bars with, when they're shown. */
  grid: Grid | null;
}

const placeOf = (m: Marked, atMs: number) => (m.grid ? barText(m.grid, atMs / 1000) : formatDuration(atMs) || '0:00');

export async function saveMarkers({ trackId, version, onChanged }: Marked, markers: SongMarker[]): Promise<boolean> {
  const next = await persistVersionPatch(trackId, version.id, { bars: { ...(version.bars ?? NO_BARS), markers: tidyMarkers(markers), manual: true } });
  if (next) onChanged(next);
  else ui.toast('Could not save the marker.');
  return !!next;
}
const listOf = (m: Marked) => m.version.bars?.markers ?? [];
const same = (a: SongMarker, b: SongMarker) => a.atMs === b.atMs && a.name === b.name;

export const moveMarker = (m: Marked, marker: SongMarker, atMs: number) => void saveMarkers(m, [...listOf(m).filter((x) => !same(x, marker)), { ...marker, atMs: Math.round(atMs) }]);

export function openMarkerMenu(m: Marked, marker: SongMarker, here: () => number) {
  const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
  const rest = () => listOf(m).filter((x) => !same(x, marker));
  ui.actions({
    title: marker.name,
    subtitle: placeOf(m, marker.atMs),
    actions: [
      {
        label: 'Rename',
        icon: <Pencil {...ic} />,
        onPress: async () => {
          const name = (await ui.prompt({ title: 'Marker name', initial: marker.name, confirmLabel: 'Save' }))?.trim();
          if (name && name !== marker.name) void saveMarkers(m, [...rest(), { ...marker, name: name.slice(0, MAX_MARKER_NAME) }]);
        },
      },
      { label: `Move to the playhead, ${placeOf(m, here())}`, icon: <Bookmark {...ic} />, onPress: () => moveMarker(m, marker, here()) },
      { label: 'Delete', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => void saveMarkers(m, rest()) },
    ],
  });
}

const USUAL = ['Intro', 'Verse', 'Pre-chorus', 'Chorus', 'Drop', 'Bridge', 'Break', 'Outro'];
/** What the next one is likely called: verses are counted. */
function ideas(markers: SongMarker[]): string[] {
  const verses = markers.flatMap((m) => /^verse\s*(\d+)?$/i.exec(m.name.trim())?.[1] ?? (/^verse$/i.test(m.name.trim()) ? '1' : [])).map(Number);
  return USUAL.map((name) => (name === 'Verse' ? `Verse ${Math.max(0, ...verses) + 1}` : name));
}

/** `atMs`: where it goes. `others`: the song's other versions, to take their markers over from. */
export function openAddMarker(m: Marked, atMs: number, others: TrackVersion[], tempo: (v: TrackVersion) => Timed | undefined) {
  const from = listOf(m).some((x) => x.name) ? undefined : others.filter((v) => v.id !== m.version.id && v.bars?.markers.some((x) => x.name)).sort((a, b) => b.versionNumber - a.versionNumber)[0];
  ui.custom({ title: `Marker at ${placeOf(m, atMs)}`, centered: true, width: 380, render: () => <Add m={m} atMs={atMs} from={from} tempo={tempo} /> });
}

function Add({ m, atMs, from, tempo }: { m: Marked; atMs: number; from?: TrackVersion; tempo: (v: TrackVersion) => Timed | undefined }) {
  const [name, setName] = useState('');
  const add = (called: string) => {
    const clean = called.trim().slice(0, MAX_MARKER_NAME);
    if (!clean) return;
    ui.dismiss();
    void saveMarkers(m, [...listOf(m).filter((x) => Math.abs(x.atMs - atMs) >= 1), { atMs: Math.round(atMs), name: clean }]);
  };
  const copy = () => {
    ui.dismiss();
    const end = m.version.durationMs ?? Infinity;
    const moved = from!.bars!.markers.map((x) => ({ ...x, atMs: Math.round(mapTime(x.atMs / 1000, tempo(from!), tempo(m.version)) * 1000) })).filter((x) => x.atMs < end);
    void saveMarkers(m, moved).then((ok) => ok && ui.toast(`Took over ${moved.length} ${moved.length === 1 ? 'marker' : 'markers'} from ${versionTag(from!)}`));
  };
  return (
    <View style={{ gap: 14 }}>
      <View style={styles.ideas}>
        {ideas(listOf(m)).map((x) => (
          <Touchable key={x} onPress={() => add(x)} haptics accessibilityLabel={`Call it ${x}`} hint="" style={styles.idea}>
            <Text style={styles.ideaText}>{x}</Text>
          </Touchable>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Field value={name} onChangeText={setName} placeholder="Or type a name" autoFocus maxLength={MAX_MARKER_NAME} returnKeyType="done" onSubmitEditing={() => add(name)} style={{ flex: 1, minWidth: 0 }} />
        <Button title="Add" disabled={!name.trim()} onPress={() => add(name)} />
      </View>
      {from ? (
        <Touchable onPress={copy} hint="" style={{ alignSelf: 'flex-start' }}>
          <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14.5, color: colors.textDim }}>Or take over all markers from {versionTag(from)}</Text>
        </Touchable>
      ) : null}
    </View>
  );
}

export function MarkerButton({ onPress, size = web ? 15 : 19 }: { onPress: () => void; size?: number }) {
  const ink = useToolInk();
  return (
    <Touchable onPress={onPress} haptics accessibilityLabel="Add a marker" hint="Add a marker at the playhead, like Verse 1 or Chorus  M" hitSlop={8}>
      <Bookmark size={size} color={ink} strokeWidth={1.9} />
    </Touchable>
  );
}

const styles = StyleSheet.create({
  ideas: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  idea: { height: web ? 28 : 36, borderRadius: 18, paddingHorizontal: web ? 12 : 15, justifyContent: 'center', backgroundColor: colors.surfaceHigh },
  ideaText: { fontFamily: fonts.medium, fontSize: web ? 12.5 : 14.5, color: colors.text },
});
