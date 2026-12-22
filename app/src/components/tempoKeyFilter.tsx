// BPM and key filters for the library (iPhone pills and the desktop sidebar share these menus).
import { shortKey } from '@shared/types';
import { Platform, StyleSheet, View } from 'react-native';

import { type BpmRange, matchesBpm } from '@/lib/libraryView';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Text, Touchable } from './primitives';

export const bpmLabel = (r: BpmRange) => (r.min === r.max ? `${r.min} BPM` : r.max >= 999 ? `${r.min}+ BPM` : `${r.min}–${r.max} BPM`);

/** "140" → exactly 140, "130-150" / "130 to 150" → range, "160+" → 160 and up. */
export function parseBpm(input: string): BpmRange | null {
  const s = input.trim().replace(/bpm/i, '').trim();
  const plus = s.match(/^(\d{2,3})\s*\+$/);
  if (plus) return { min: Number(plus[1]), max: 999 };
  const m = s.match(/^(\d{2,3})(?:\s*(?:-|–|—|to)\s*(\d{2,3}))?$/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

// 20-BPM buckets cover the usual neighbourhoods (boom bap, house, trap/drill, …) without a slider.
const BUCKETS: BpmRange[] = [
  { min: 0, max: 99 },
  { min: 100, max: 119 },
  { min: 120, max: 139 },
  { min: 140, max: 159 },
  { min: 160, max: 999 },
];
const bucketLabel = (r: BpmRange) => (r.min === 0 ? 'Under 100' : r.max >= 999 ? `${r.min}+` : `${r.min}–${r.max}`);

export function openBpmFilter(current: BpmRange | null, onChange: (r: BpmRange | null) => void) {
  const tracks = useLibrary.getState().tracks;
  const same = (r: BpmRange) => !!current && current.min === r.min && current.max === r.max;
  const buckets = BUCKETS.map((r) => ({ r, n: tracks.filter((t) => matchesBpm(t, r)).length })).filter((b) => b.n > 0);
  ui.actions({
    title: 'BPM',
    actions: [
      { label: 'Any BPM', selected: !current, onPress: () => onChange(null) },
      ...buckets.map(({ r, n }, i) => ({ label: `${bucketLabel(r)} · ${n}`, selected: same(r), separatorBefore: i === 0, onPress: () => onChange(r) })),
      {
        label: current && !BUCKETS.some(same) ? `${bpmLabel(current)}…` : 'Exact or range…',
        selected: !!current && !BUCKETS.some(same),
        separatorBefore: true,
        onPress: async () => {
          const s = await ui.prompt({
            title: 'BPM',
            placeholder: '140, or 130-150',
            initial: current && !BUCKETS.some(same) ? (current.min === current.max ? String(current.min) : `${current.min}-${current.max}`) : '',
            confirmLabel: 'Filter',
            allowEmpty: true,
          });
          if (s == null) return;
          if (!s.trim()) return onChange(null);
          const r = parseBpm(s);
          if (!r) return ui.toast('Try a tempo like 140, or a range like 130-150.');
          onChange(r);
        },
      },
    ],
  });
}

const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const keyOrder = (k: string) => {
  const [root, mode] = k.split(' ');
  return ROOTS.indexOf(root ?? '') * 2 + (mode === 'minor' ? 1 : 0);
};

/** Keys that appear in the library as chips (minor and major rows, pitch order) with track counts. */
export function openKeyFilter(current: string | null, onChange: (key: string | null) => void) {
  const counts = new Map<string, number>();
  for (const t of useLibrary.getState().tracks) {
    const k = t.currentVersion?.key;
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const keys = [...counts.keys()].sort((a, b) => keyOrder(a) - keyOrder(b));
  if (!keys.length) return ui.toast('No keys detected yet.');
  const pick = (k: string | null) => {
    ui.dismiss();
    onChange(k);
  };
  const row = (mode: 'minor' | 'major') => {
    const list = keys.filter((k) => k.endsWith(mode));
    if (!list.length) return null;
    return (
      <View style={{ gap: 6 }}>
        <Text variant="eyebrow">{mode === 'minor' ? 'Minor' : 'Major'}</Text>
        <View style={styles.chips}>
          {list.map((k) => (
            <Chip key={k} label={shortKey(k)} count={counts.get(k)} active={current === k} onPress={() => pick(k)} />
          ))}
        </View>
      </View>
    );
  };
  ui.custom({
    title: 'Key',
    width: 300,
    render: () => (
      <View style={{ gap: web ? 12 : 16, paddingTop: 4, paddingBottom: web ? 6 : 8 }}>
        <View style={styles.chips}>
          <Chip label="Any key" active={!current} onPress={() => pick(null)} />
        </View>
        {row('minor')}
        {row('major')}
      </View>
    ),
  });
}

function Chip({ label, count, active, onPress }: { label: string; count?: number; active: boolean; onPress: () => void }) {
  return (
    <Touchable onPress={onPress} haptics accessibilityLabel={count != null ? `${label}, ${count} tracks` : label} style={[styles.chip, active && { backgroundColor: colors.text }]}>
      <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: active ? colors.accentText : colors.text }}>{label}</Text>
      {count != null ? <Text style={{ fontSize: web ? 11 : 12, color: active ? '#555' : colors.textFaint }}>{count}</Text> : null}
    </Touchable>
  );
}

const web = Platform.OS === 'web';
const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: web ? 6 : 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: web ? 26 : 34, paddingHorizontal: web ? 10 : 13, borderRadius: web ? 13 : 17, backgroundColor: colors.surfaceHigh },
});
