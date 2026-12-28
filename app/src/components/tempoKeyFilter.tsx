// BPM and key filters: the panels behind the BPM and Key pills (a sheet on the phone, a popover on desktop).
import { type ReactNode, useMemo, useState } from 'react';
import { type GestureResponderEvent, Platform, StyleSheet, View } from 'react-native';
import { create } from 'zustand';

import { type BpmRange, type KeyFilter, type KeyMode, keyParts } from '@/lib/libraryView';
import { kv } from '@/lib/storage';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Button, Field, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';

// ---------------------------------------------------------------- BPM

/** What an open end is stored as. */
const NO_MIN = 0;
const NO_MAX = 999;
/** The slider's ends; at an end that side is open. Other tempos can be typed. */
const LOW = 40;
const HIGH = 220;

export const bpmLabel = (r: BpmRange) => (r.min === r.max ? `${r.min} BPM` : r.max >= NO_MAX ? `${r.min}+ BPM` : r.min <= NO_MIN ? `Up to ${r.max} BPM` : `${r.min}–${r.max} BPM`);

export function openBpmFilter(current: BpmRange | null, onChange: (r: BpmRange | null) => void) {
  ui.custom({ title: web ? undefined : 'BPM', width: 268, render: () => <BpmPanel initial={current} onChange={onChange} /> });
}

const digits = (s: string) => s.replace(/\D/g, '').slice(0, 3);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function BpmPanel({ initial, onChange }: { initial: BpmRange | null; onChange: (r: BpmRange | null) => void }) {
  const [exact, setExact] = useState(!!initial && initial.min === initial.max);
  // As typed; empty = open. An exact tempo lives in `lo`.
  const [lo, setLo] = useState(initial && initial.min > NO_MIN ? String(initial.min) : '');
  const [hi, setHi] = useState(initial && initial.max < NO_MAX && initial.max !== initial.min ? String(initial.max) : '');

  const apply = (one: boolean, a: string, b: string) => {
    const from = Number(a);
    const to = Number(b);
    if (one) return onChange(from ? { min: from, max: from } : null);
    if (!from && !to) return onChange(null);
    const [min, max] = [from || NO_MIN, to || NO_MAX];
    onChange({ min: Math.min(min, max), max: Math.max(min, max) });
  };
  const put = (a: string, b: string, save = true) => {
    setLo(a);
    setHi(b);
    if (save) apply(exact, a, b);
  };
  const type = (which: 'lo' | 'hi') => (text: string) => {
    const v = digits(text);
    // "14" on the way to "140" isn't a tempo yet.
    put(which === 'lo' ? v : lo, which === 'hi' ? v : hi, !v || Number(v) >= 20);
  };
  /** Done typing: use whatever is there, the lower number first. */
  const settle = () => (!exact && lo && hi && Number(lo) > Number(hi) ? put(hi, lo) : put(lo, hi));
  const setMode = (one: boolean) => {
    if (one === exact) return;
    const from = Number(lo);
    const to = Number(hi);
    // Exact takes the middle of the range, and a range starts around the exact tempo.
    const a = one ? (from && to ? Math.round((from + to) / 2) : from || to) : Math.max(1, from - 5);
    const next: [string, string] = !from && !to ? ['', ''] : [String(a), one ? '' : String(from + 5)];
    setExact(one);
    setLo(next[0]);
    setHi(next[1]);
    apply(one, ...next);
  };
  const slide = (values: number[], done: boolean) => {
    if (exact) return put(String(values[0]), '', done);
    const [a = LOW, b = HIGH] = values;
    put(a <= LOW ? '' : String(a), b >= HIGH ? '' : String(b), done);
  };

  const field = { onBlur: settle, onSubmitEditing: settle, keyboardType: 'number-pad' as const, selectTextOnFocus: true, style: styles.field };
  return (
    <View style={styles.panel}>
      <Segments
        value={exact ? 'exact' : 'range'}
        options={[
          { id: 'range', label: 'Range' },
          { id: 'exact', label: 'Exact' },
        ]}
        onChange={(id) => setMode(id === 'exact')}
      />
      <View style={styles.fields}>
        <Field {...field} value={lo} onChangeText={type('lo')} placeholder={exact ? 'BPM' : 'Min'} accessibilityLabel={exact ? 'BPM' : 'Lowest BPM'} />
        {exact ? null : (
          <>
            <Text style={{ color: colors.textFaint }}>–</Text>
            <Field {...field} value={hi} onChangeText={type('hi')} placeholder="Max" accessibilityLabel="Highest BPM" />
          </>
        )}
      </View>
      <View>
        <RangeSlider values={exact ? [Number(lo) || 120] : [Number(lo) || LOW, Number(hi) || HIGH]} idle={!lo && !hi} onChange={slide} />
        <View style={styles.ends}>
          <Text style={styles.end}>{LOW}</Text>
          <Text style={styles.end}>{exact ? HIGH : `${HIGH}+`}</Text>
        </View>
      </View>
      <Footer
        canClear={!!(lo || hi)}
        onClear={() => put('', '')}
        onDone={() => {
          settle();
          ui.dismiss();
        }}
      />
    </View>
  );
}

const THUMB = web ? 14 : 24;

/** One or two handles between LOW and HIGH, in whole BPM. `idle`: nothing chosen yet. */
function RangeSlider({ values, idle, onChange }: { values: number[]; idle: boolean; onChange: (values: number[], done: boolean) => void }) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<{ handle: number; x: number; pageX: number; values: number[] } | null>(null);
  const shown = (drag?.values ?? values).map((v) => clamp(v, LOW, HIGH));
  const span = Math.max(1, width - THUMB);
  const xOf = (v: number) => ((v - LOW) / (HIGH - LOW)) * span;
  const valueAt = (x: number) => Math.round(LOW + (clamp(x - THUMB / 2, 0, span) / span) * (HIGH - LOW));

  const moved = (handle: number, v: number) => {
    if (shown.length === 1) return [v];
    const [a = LOW, b = HIGH] = shown;
    return handle === 0 ? [Math.min(v, b), b] : [a, Math.max(v, a)];
  };
  const grab = (e: GestureResponderEvent) => {
    const x = e.nativeEvent.locationX;
    const v = valueAt(x);
    const [a = LOW, b = a] = shown;
    // Both in the same spot: the one that can still move.
    const handle = shown.length === 1 ? 0 : a === b ? (v < a || a >= HIGH ? 0 : 1) : Math.abs(v - a) <= Math.abs(v - b) ? 0 : 1;
    const next = moved(handle, v);
    setDrag({ handle, x, pageX: e.nativeEvent.pageX, values: next });
    onChange(next, false);
  };
  const move = (e: GestureResponderEvent) => {
    if (!drag) return;
    const next = moved(drag.handle, valueAt(drag.x + e.nativeEvent.pageX - drag.pageX));
    if (next.every((v, i) => v === drag.values[i])) return;
    setDrag({ ...drag, values: next });
    onChange(next, false);
  };
  const drop = () => {
    if (!drag) return;
    onChange(drag.values, true);
    setDrag(null);
  };

  const left = shown.length === 1 ? 0 : xOf(shown[0]!);
  const right = xOf(shown[shown.length - 1]!);
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={grab}
      onResponderMove={move}
      onResponderRelease={drop}
      onResponderTerminate={drop}
      style={[styles.slider, web && ({ cursor: 'pointer', userSelect: 'none' } as object)]}>
      <View pointerEvents="none" style={styles.rail} />
      {width ? (
        <>
          <View pointerEvents="none" style={[styles.fill, { left: left + THUMB / 2, width: right - left }, idle && { backgroundColor: colors.textFaint }]} />
          {shown.map((v, i) => (
            <View key={i} pointerEvents="none" style={[styles.thumb, { left: xOf(v) }, idle && { backgroundColor: colors.textDim }]} />
          ))}
        </>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- key

export type Spelling = 'sharps' | 'flats';
const SPELLING_KEY = 'pocket.keySpelling';
/** Which name the black keys go by in the key filter (also in Settings). */
export const useSpelling = create<{ spelling: Spelling }>(() => ({ spelling: 'sharps' }));
void kv.get<Spelling>(SPELLING_KEY).then((spelling) => {
  if (spelling === 'sharps' || spelling === 'flats') useSpelling.setState({ spelling });
});
export const setSpelling = (spelling: Spelling) => {
  useSpelling.setState({ spelling });
  void kv.set(SPELLING_KEY, spelling);
};

const NOTES: Record<Spelling, string[]> = {
  sharps: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
  flats: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'],
};
const WHITE = [0, 2, 4, 5, 7, 9, 11];
/** As they sit above the white keys, with the gap between E and F. */
const BLACK = [1, 3, null, 6, 8, 10];
const MODES: { id: KeyMode; label: string }[] = [
  { id: 'major', label: 'Major' },
  { id: 'minor', label: 'Minor' },
];

/** "F# minor", "F#" or "Minor", as the filter pill shows it. */
export function keyLabel(f: KeyFilter): string {
  const note = f.root === null ? '' : NOTES[useSpelling.getState().spelling][f.root]!;
  if (!f.mode) return note;
  return note ? `${note} ${f.mode}` : f.mode === 'major' ? 'Major' : 'Minor';
}

export function openKeyFilter(current: KeyFilter | null, onChange: (key: KeyFilter | null) => void) {
  ui.custom({ title: web ? undefined : 'Key', width: 292, render: () => <KeyPanel initial={current} onChange={onChange} /> });
}

function KeyPanel({ initial, onChange }: { initial: KeyFilter | null; onChange: (key: KeyFilter | null) => void }) {
  const [filter, setFilter] = useState<KeyFilter>(initial ?? { root: null, mode: null });
  const spelling = useSpelling((s) => s.spelling);
  const tracks = useLibrary((s) => s.tracks);
  /** What the library has, as "6 minor", "6" and "minor": the rest is dimmed. */
  const have = useMemo(() => {
    const seen = new Set<string>();
    for (const t of tracks) {
      const k = keyParts(t.currentVersion?.key);
      if (k) seen.add(`${k.root} ${k.mode}`).add(String(k.root)).add(k.mode);
    }
    return seen;
  }, [tracks]);

  const pick = (part: Partial<KeyFilter>) => {
    const next = { ...filter, ...part };
    setFilter(next);
    onChange(next.root === null && next.mode === null ? null : next);
  };
  const note = (root: number, black = false) => (
    <Choice
      label={NOTES[spelling][root]!}
      active={filter.root === root}
      dim={!have.has(filter.mode ? `${root} ${filter.mode}` : String(root))}
      dark={black}
      onPress={() => pick({ root: filter.root === root ? null : root })}
    />
  );

  return (
    <View style={styles.panel}>
      <View style={{ gap: GAP }}>
        <View style={styles.keys}>
          <View style={{ flex: 0.5 }} />
          {BLACK.map((root, i) => (
            <View key={i} style={styles.key}>
              {root === null ? null : note(root, true)}
            </View>
          ))}
          <View style={{ flex: 0.5 }} />
        </View>
        <View style={styles.keys}>
          {WHITE.map((root) => (
            <View key={root} style={styles.key}>
              {note(root)}
            </View>
          ))}
        </View>
      </View>
      <View style={styles.keys}>
        {MODES.map((m) => (
          <View key={m.id} style={styles.key}>
            <Choice
              label={m.label}
              active={filter.mode === m.id}
              dim={!have.has(filter.root === null ? m.id : `${filter.root} ${m.id}`)}
              onPress={() => pick({ mode: filter.mode === m.id ? null : m.id })}
            />
          </View>
        ))}
      </View>
      <Footer canClear={filter.root !== null || filter.mode !== null} onClear={() => pick({ root: null, mode: null })} onDone={ui.dismiss}>
        <Segments
          small
          value={spelling}
          options={[
            { id: 'sharps', label: '♯', name: 'Sharps' },
            { id: 'flats', label: '♭', name: 'Flats' },
          ]}
          onChange={(id) => {
            setSpelling(id);
            // The pill spells it out too.
            if (filter.root !== null) onChange({ ...filter });
          }}
        />
      </Footer>
    </View>
  );
}

function Choice({ label, active, dim, dark, onPress }: { label: string; active: boolean; dim: boolean; dark?: boolean; onPress: () => void }) {
  return (
    <Touchable
      onPress={onPress}
      haptics
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={dim ? `${label}, no songs` : label}
      style={[styles.choice, dark && styles.choiceDark, active && styles.choiceOn]}>
      <Text style={[styles.choiceText, { color: active ? colors.accentText : dim ? colors.textFaint : colors.text }]}>{label}</Text>
    </Touchable>
  );
}

// ---------------------------------------------------------------- shared

/** A switch between two: as wide as the panel, or `small` with just a sign on each side. */
function Segments<T extends string>({ value, options, onChange, small }: { value: T; options: { id: T; label: string; name?: string }[]; onChange: (id: T) => void; small?: boolean }) {
  return (
    <View style={[styles.segments, small && styles.segmentsSmall]}>
      <View
        pointerEvents="none"
        style={[
          styles.segmentOn,
          { width: `${100 / options.length}%`, left: `${(100 / options.length) * options.findIndex((o) => o.id === value)}%` },
          web && ({ transition: 'left .24s cubic-bezier(.3,1.2,.5,1)' } as object),
        ]}
      />
      {options.map((o) => (
        <Touchable
          key={o.id}
          onPress={() => onChange(o.id)}
          haptics
          accessibilityRole="button"
          accessibilityLabel={o.name ?? o.label}
          accessibilityState={{ selected: value === o.id }}
          {...(web && o.name ? { dataSet: { hint: o.name } } : null)}
          hitSlop={{ top: 6, bottom: 6 }}
          style={styles.segment}>
          <Text style={{ fontFamily: fonts.medium, fontSize: small ? (web ? 14 : 17) : web ? 12.5 : 14, color: value === o.id ? colors.text : colors.textDim }}>{o.label}</Text>
        </Touchable>
      ))}
    </View>
  );
}

function Footer({ canClear, onClear, onDone, children }: { canClear: boolean; onClear: () => void; onDone: () => void; children?: ReactNode }) {
  return (
    <View style={styles.footer}>
      <Touchable onPress={onClear} disabled={!canClear} haptics hitSlop={8}>
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.textDim }}>Clear</Text>
      </Touchable>
      <View style={{ flex: 1 }} />
      {children}
      <Button title="Done" size="sm" pill onPress={onDone} />
    </View>
  );
}

const GAP = web ? 5 : 7;
const LINE = web ? '#2E2E33' : '#2A2A2F';
const styles = StyleSheet.create({
  panel: { gap: web ? 12 : 18, paddingTop: web ? 6 : 4, paddingBottom: web ? 2 : 4 },
  segments: { flexDirection: 'row', height: web ? 32 : 40, borderRadius: web ? 9 : 12, backgroundColor: web ? '#101012' : colors.bg },
  segmentsSmall: { width: web ? 60 : 84, height: web ? 28 : 36, marginRight: web ? 8 : 12 },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // The gap around it is a border in the switch's own color, so it stays exactly half of it.
  segmentOn: { position: 'absolute', top: 0, bottom: 0, borderRadius: web ? 9 : 12, borderWidth: 2, borderColor: web ? '#101012' : colors.bg, backgroundColor: web ? '#34343A' : '#2A2A2F' },
  fields: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: { flex: 1, minWidth: 0, textAlign: 'center', fontVariant: ['tabular-nums'], backgroundColor: web ? '#101012' : colors.bg },
  slider: { height: web ? 20 : 32, justifyContent: 'center' },
  rail: { height: 4, borderRadius: 2, backgroundColor: LINE },
  fill: { position: 'absolute', height: 4, borderRadius: 2, backgroundColor: colors.text },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: colors.text },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2, userSelect: 'none' },
  end: { fontSize: web ? 11 : 12, color: colors.textFaint, fontVariant: ['tabular-nums'] },
  // Half a gap around every key (taken back here), so a black key sits exactly between its two white ones.
  keys: { flexDirection: 'row', marginHorizontal: -GAP / 2 },
  key: { flex: 1, paddingHorizontal: GAP / 2 },
  choice: { height: web ? 32 : 44, borderRadius: web ? 7 : 10, alignItems: 'center', justifyContent: 'center', backgroundColor: web ? '#26262A' : colors.surfaceHigh },
  choiceDark: { backgroundColor: web ? '#101012' : colors.bg },
  choiceOn: { backgroundColor: colors.text },
  choiceText: { fontFamily: fonts.medium, fontSize: web ? 12.5 : 15 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: web ? 10 : 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: LINE,
  },
});
