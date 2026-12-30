// The people in the songs. Whoever produces, sings, raps or is the artist comes from one list, so everything by one person
// can be found together: picking them for one song or many, filtering by them, and what they're part of.
import { hasPerson, hasProducer, joinProducers, peopleOf, producersOf, type Track, vocalistsOf } from '@shared/types';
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

type Role = 'producer' | 'vocalist';
const namesOf = (t: Track, role: Role) => producersOf({ producer: t[role] });
const has = (t: Track, role: Role, name: string) => namesOf(t, role).some((x) => x.toLowerCase() === name.toLowerCase());

/** Everyone in these songs with how many they're part of, most first. However it's typed, a name counts as one person. */
export function peopleIn(tracks: Track[]): { name: string; count: number }[] {
  const all = new Map<string, { name: string; count: number }>();
  for (const t of tracks) {
    for (const name of peopleOf(t)) {
      const p = all.get(name.toLowerCase());
      if (p) {
        p.count++;
        // "Jared" rather than "jared", if it's written like that anywhere.
        if (p.name === p.name.toLowerCase()) p.name = name;
      } else all.set(name.toLowerCase(), { name, count: 1 });
    }
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** What someone is part of. A stem only when its song isn't in there already. */
export function songsWith(name: string, { tracks, stems }: { tracks: Track[]; stems: Track[] }): Track[] {
  const songs = tracks.filter((t) => hasPerson(t, name));
  const there = new Set(songs.map((t) => t.id));
  return [...songs, ...stems.filter((t) => hasPerson(t, name) && !there.has(t.parentId ?? ''))];
}

/** "3 produced · 2 vocals" */
export function partsOf(name: string, songs: Track[]): string {
  const n = (of: (t: Track) => boolean) => songs.filter(of).length;
  const sings = (t: Track) => vocalistsOf(t).some((x) => x.toLowerCase() === name.toLowerCase());
  const [produced, vocals] = [n((t) => hasProducer(t, name)), n(sings)];
  const artist = n((t) => hasPerson({ artist: t.artist }, name));
  return [produced && `${produced} produced`, vocals && `${vocals} ${vocals === 1 ? 'vocal' : 'vocals'}`, artist && `${artist} as artist`].filter(Boolean).join(' · ');
}

const names = new WeakMap<Track[], Map<string, string>>();
/** As it's written in the songs, for a name typed or taken from an address. */
export function nameOf(name: string, { tracks, stems }: { tracks: Track[]; stems: Track[] }): string {
  const look = (list: Track[]) => {
    let known = names.get(list);
    if (!known) names.set(list, (known = new Map(peopleIn(list).map((p) => [p.name.toLowerCase(), p.name]))));
    return known.get(name.toLowerCase());
  };
  return look(tracks) ?? look(stems) ?? name;
}

/** What someone did on a song. */
export const ROLES = [
  { id: 'produced', label: 'Produced', first: 'Produced first', did: (t: Track, name: string) => has(t, 'producer', name) },
  { id: 'vocals', label: 'Vocals', first: 'Vocals first', did: (t: Track, name: string) => has(t, 'vocalist', name) },
] as const;
export type RoleId = (typeof ROLES)[number]['id'];

export const personPath = (name: string) => `/person/${encodeURIComponent(name.toLowerCase())}`;

/** Typed names, as they're written for the people who are already there. */
export function asKnown(typed: string): string[] {
  const { tracks, stems } = useLibrary.getState();
  const known = new Map(peopleIn([...tracks, ...stems]).map((p) => [p.name.toLowerCase(), p.name]));
  return producersOf({ producer: typed }).map((n) => known.get(n.toLowerCase()) ?? n);
}

/** "Produced by Kian, Jared" */
export const producerText = (t: Pick<Track, 'producer'>) => (t.producer ? `Produced by ${producersOf(t).join(', ')}` : '');

const menuOf = (ids: string[]): MenuDialog => ({ kind: 'custom', title: 'Produced by', render: () => <PeoplePicker ids={ids} role="producer" /> });
export const producerMenu = menuOf;
export const openProducers = (ids: string[]) => ui.menu(menuOf(ids));

export const openVocalists = (track: Track) => ui.menu({ kind: 'custom', title: 'Vocals', render: () => <PeoplePicker ids={[track.id]} role="vocalist" /> });

const change = (ids: string[], role: Role, next: (now: string[]) => string[]) =>
  void patchAll(ids, (t) => {
    const value = joinProducers(next(namesOf(t, role)));
    return value === (t[role] ?? null) ? null : { optimistic: { ...t, [role]: value }, body: { [role]: value } };
  });

async function addPeople(ids: string[], role: Role) {
  const typed = await ui.prompt({ title: role === 'producer' ? 'Produced by' : 'Vocals', placeholder: role === 'producer' ? 'A name, or several with commas' : 'Who sings or raps? Several with commas', confirmLabel: 'Add' });
  if (!typed) return;
  const them = asKnown(typed);
  if (them.length) change(ids, role, (now) => [...now, ...them]);
}

/** ✓ when every picked song has them, – when some do. Tapping adds them to all (or takes them off all). */
function PeoplePicker({ ids, role }: { ids: string[]; role: Role }) {
  const all = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const me = useAuth((s) => s.user?.displayName?.replace(/,/g, ' ').trim());
  const tracks = useMemo(() => ids.map((id) => findTrack({ tracks: all, stems }, id)).filter((t): t is Track => !!t), [ids, all, stems]);
  const known = useMemo(() => {
    const everything = [...all, ...stems];
    const often = new Map<string, number>();
    for (const t of everything) for (const n of namesOf(t, role)) often.set(n.toLowerCase(), (often.get(n.toLowerCase()) ?? 0) + 1);
    const by = (p: { name: string }) => often.get(p.name.toLowerCase()) ?? 0;
    // Everyone, first whoever does this most.
    return peopleIn(everything)
      .sort((a, b) => by(b) - by(a))
      .map((p) => p.name);
  }, [all, stems, role]);
  const isMe = (name: string) => name.toLowerCase() === me?.toLowerCase();
  const names = me && !known.some(isMe) ? [me, ...known] : known;

  const toggle = (name: string) => {
    const off = tracks.every((t) => has(t, role, name));
    change(ids, role, (now) => (off ? now.filter((x) => x.toLowerCase() !== name.toLowerCase()) : [...now, name]));
  };

  const ic = { size: web ? 15 : 20, color: colors.text, strokeWidth: 2 };
  return (
    <SheetScroll max={420}>
      <PersonRow label={names.length ? 'Someone else…' : 'Add a name…'} mark={<Plus {...ic} strokeWidth={1.6} />} onPress={() => void addPeople(ids, role)} />
      {names.map((name) => {
        const n = tracks.filter((t) => has(t, role, name)).length;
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
export const personFilterLabel = (p: string | null) => (p === null ? 'People' : p === NOBODY ? 'No producer' : p);

export function openPersonFilter(tracks: Track[], current: string | null, onChange: (name: string | null) => void) {
  const missing = tracks.filter((t) => !t.producer).length;
  const people = peopleIn(tracks);
  ui.actions({
    title: 'People',
    actions: [
      { label: 'Anyone', selected: current === null, onPress: () => onChange(null) },
      ...people.map((p, i) => ({ label: `${p.name} · ${p.count}`, separatorBefore: !i, selected: current?.toLowerCase() === p.name.toLowerCase(), onPress: () => onChange(p.name) })),
      ...(missing ? [{ label: `No producer filled in · ${missing}`, separatorBefore: true, selected: current === NOBODY, onPress: () => onChange(NOBODY) }] : []),
    ],
  });
}
