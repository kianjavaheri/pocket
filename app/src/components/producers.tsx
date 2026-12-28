// Who produced a song: picking them for one song or many, and choosing one to filter by.
import { hasProducer, joinProducers, producersOf, type Track } from '@shared/types';
import { Check, Minus, Plus } from 'lucide-react-native';
import { useMemo } from 'react';
import { Platform, View } from 'react-native';

import { useAuth } from '@/stores/auth';
import { findTrack, useLibrary } from '@/stores/library';
import { type MenuDialog, ui } from '@/stores/ui';
import { colors } from '@/theme';
import { patchAll } from './patchAll';
import { Text, Touchable } from './primitives';
import { SheetScroll } from './SheetScroll';

const web = Platform.OS === 'web';

/** Everyone in these songs with how many are theirs, most first. However it's typed, a name counts as one person. */
export function producersIn(tracks: Track[]): { name: string; count: number }[] {
  const all = new Map<string, { name: string; count: number }>();
  for (const t of tracks) {
    for (const name of producersOf(t)) {
      const p = all.get(name.toLowerCase());
      if (p) p.count++;
      else all.set(name.toLowerCase(), { name, count: 1 });
    }
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** "Produced by Kian, Jared" */
export const producerText = (t: Pick<Track, 'producer'>) => (t.producer ? `Produced by ${producersOf(t).join(', ')}` : '');

const menuOf = (ids: string[]): MenuDialog => ({ kind: 'custom', title: 'Produced by', render: () => <ProducerPicker ids={ids} /> });
export const producerMenu = menuOf;
export const openProducers = (ids: string[]) => ui.menu(menuOf(ids));

/** ✓ when every picked song has them, – when some do. Tapping adds them to all (or takes them off all). */
function ProducerPicker({ ids }: { ids: string[] }) {
  const all = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const me = useAuth((s) => s.user?.displayName?.replace(/,/g, ' ').trim());
  const tracks = useMemo(() => ids.map((id) => findTrack({ tracks: all, stems }, id)).filter((t): t is Track => !!t), [ids, all, stems]);
  const known = useMemo(() => producersIn([...all, ...stems]).map((p) => p.name), [all, stems]);
  const isMe = (name: string) => name.toLowerCase() === me?.toLowerCase();
  const names = me && !known.some(isMe) ? [me, ...known] : known;

  const set = (change: (now: string[]) => string[]) =>
    void patchAll(ids, (t) => {
      const producer = joinProducers(change(producersOf(t)));
      return producer === (t.producer ?? null) ? null : { optimistic: { ...t, producer }, body: { producer } };
    });
  const toggle = (name: string) => {
    const off = tracks.every((t) => hasProducer(t, name));
    set((now) => (off ? now.filter((x) => x.toLowerCase() !== name.toLowerCase()) : [...now, name]));
  };
  const add = async () => {
    const typed = await ui.prompt({ title: 'Produced by', placeholder: 'A name, or several with commas', confirmLabel: 'Add' });
    if (!typed) return;
    // Someone who's already there keeps the spelling they have.
    const them = producersOf({ producer: typed }).map((n) => names.find((x) => x.toLowerCase() === n.toLowerCase()) ?? n);
    if (them.length) set((now) => [...now, ...them]);
  };

  const ic = { size: web ? 15 : 20, color: colors.text, strokeWidth: 2 };
  return (
    <SheetScroll max={420}>
      <PersonRow label={names.length ? 'Someone else…' : 'Add a name…'} mark={<Plus {...ic} strokeWidth={1.6} />} onPress={() => void add()} />
      {names.map((name) => {
        const n = tracks.filter((t) => hasProducer(t, name)).length;
        return <PersonRow key={name.toLowerCase()} label={name} you={isMe(name)} mark={n && n === tracks.length ? <Check {...ic} /> : n ? <Minus {...ic} color={colors.textDim} /> : null} onPress={() => toggle(name)} />;
      })}
    </SheetScroll>
  );
}

function PersonRow({ label, you, mark, onPress }: { label: string; you?: boolean; mark?: React.ReactNode; onPress: () => void }) {
  return (
    <Touchable onPress={onPress} haptics style={{ flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 14, paddingVertical: web ? 6 : 12, paddingHorizontal: web ? 4 : 0, minHeight: web ? 28 : 44 }}>
      <Text numberOfLines={1} variant={web ? 'body' : 'label'} style={{ flex: 1 }}>
        {label}
        {you ? <Text style={{ color: colors.textFaint }}> (you)</Text> : null}
      </Text>
      <View>{mark}</View>
    </Touchable>
  );
}

/** What the filter is stored as for songs that say nothing. */
export const NOBODY = '';
export const producerFilterLabel = (p: string | null) => (p === null ? 'Producer' : p === NOBODY ? 'No producer' : p);

export function openProducerFilter(tracks: Track[], current: string | null, onChange: (name: string | null) => void) {
  const missing = tracks.filter((t) => !t.producer).length;
  const people = producersIn(tracks);
  ui.actions({
    title: 'Produced by',
    actions: [
      { label: 'Anyone', selected: current === null, onPress: () => onChange(null) },
      ...people.map((p, i) => ({ label: `${p.name} · ${p.count}`, separatorBefore: !i, selected: current?.toLowerCase() === p.name.toLowerCase(), onPress: () => onChange(p.name) })),
      ...(missing ? [{ label: `Not filled in · ${missing}`, separatorBefore: true, selected: current === NOBODY, onPress: () => onChange(NOBODY) }] : []),
    ],
  });
}
