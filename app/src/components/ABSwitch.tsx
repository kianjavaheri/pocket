// A/B: two places to flip between while a song plays. Each holds any version or stem of the song. Until you put something
// in one yourself, they're what's on and what was on before it.
import { surelyTimed, type Timed } from '@shared/bars';
import { versionOfStem } from '@shared/stemVersions';
import { type Track, type TrackVersion, versionTag, versionTitle } from '@shared/types';
import { ArrowLeftRight, AudioLines, ChevronDown, Layers } from 'lucide-react-native';
import { useContext, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { create } from 'zustand';

import { api } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { findTrack, useLibrary } from '@/stores/library';
import { prefetchVersion, usePlayer } from '@/stores/player';
import { type SheetAction, ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Flares } from './flares';
import { OnColor, SHADE, Text, Touchable, useToolInk } from './primitives';
import { useStemFiles } from './songStems';

const web = Platform.OS === 'web';
const pointer = web && !isPhoneBrowser;

/** A file that can be in A or B. `trackId`: the song's, or the stem's. */
export interface Heard {
  trackId: string;
  file: TrackVersion;
  name: string;
  /** In the list to pick from. */
  title: string;
  stem: boolean;
}
type Side = 'a' | 'b';
/** `picked`: put there by hand, so playing something else leaves them alone. */
type Slots = Record<Side, Heard> & { picked?: boolean };

/** By the song's id, for as long as Pocket is open. */
const useSlots = create<Record<string, Slots | undefined>>(() => ({}));

/** What was put in A and B on a song's page, for the share menu. */
export const abOf = (songId: string): [string, string] | null => {
  const s = useSlots.getState()[songId];
  return s ? [s.a.file.id, s.b.file.id] : null;
};

type Files = ReturnType<typeof useStemFiles>;
const NONE: TrackVersion[] = [];

export type AB = ReturnType<typeof useAB>;

/** `shown`: the file the page is showing, `songVersion`: the version a stem goes back to. */
export function useAB({ track, versions, stemFiles, songVersion, shown }: { track: Track | undefined; versions: TrackVersion[]; stemFiles: Files; songVersion?: TrackVersion; shown?: TrackVersion }) {
  // On a stem's own page the song and the other stems have to be looked up.
  const parentId = track?.parentId ?? null;
  const parent = useLibrary((s) => (parentId ? findTrack(s, parentId) : undefined));
  const siblings = useStemFiles(parentId);
  const [theirs, setTheirs] = useState<{ id: string; versions: TrackVersion[] } | null>(null);
  const newest = parent?.currentVersion?.id;
  useEffect(() => {
    if (!parentId) return;
    let alive = true;
    // Offline: its newest version will do.
    api.versions(parentId).then((v) => alive && setTheirs({ id: parentId, versions: v }), () => {});
    return () => {
      alive = false;
    };
  }, [parentId, newest]);

  const song = parentId ? parent : track;
  const songId = song?.id ?? track?.id ?? '';
  const ofSong = !parentId ? versions : theirs?.id === parentId ? theirs.versions : parent?.currentVersion ? [parent.currentVersion] : NONE;
  const files = parentId ? siblings : stemFiles;
  const madeFor = (file: TrackVersion) => (song ? versionOfStem(file, { title: song.title, versions: ofSong }) : null);

  const byNumber = (list: TrackVersion[]) => [...list].sort((a, b) => b.versionNumber - a.versionNumber);
  const all: Heard[] = [
    ...byNumber(ofSong).map((file) => ({ trackId: songId, file, name: ofSong.length > 1 ? versionTag(file) : 'Song', title: ofSong.length > 1 ? versionTitle(file) : 'Song', stem: false })),
    ...files.flatMap(({ stem, files: own }) =>
      byNumber(own).map((file, i) => {
        const from = i ? madeFor(file) : null;
        const name = from ? `${stem.title} ${versionTag(from)}` : i ? `${stem.title} ${versionTag(file)}` : stem.title;
        return { trackId: stem.id, file, name, title: name, stem: true };
      }),
    ),
  ];
  const find = (fileId: string | undefined) => all.find((x) => x.file.id === fileId);
  /** Not everything is here yet: what isn't found may still be there. */
  const waiting = parentId ? theirs?.id !== parentId : versions.length < (track?.versionCount ?? 0);
  /** As it's called now, or as it was while the list is on its way. */
  const still = (x: Heard | undefined) => x && (find(x.file.id) ?? (waiting ? x : undefined));

  const playingId = usePlayer((s) => s.queue[s.index]?.version.id);
  const on = find(playingId) ?? find(shown?.id);
  /** What to compare with, when nothing was chosen or played before. */
  const partnerOf = (x: Heard): Heard | undefined => {
    if (x.stem && x.trackId !== track?.id && songVersion && find(songVersion.id)) return find(songVersion.id);
    const others = all.filter((o) => o.trackId === x.trackId && o.file.id !== x.file.id);
    return others.find((o) => o.file.versionNumber < x.file.versionNumber) ?? others.pop() ?? all.find((o) => o.stem !== x.stem);
  };
  const saved = useSlots((s) => s[songId]);
  let slots = saved;
  if (!still(slots?.a) || !still(slots?.b) || (!slots!.picked && on && on.file.id !== slots!.a.file.id && on.file.id !== slots!.b.file.id)) {
    const other = on && partnerOf(on);
    slots = on && other ? { a: on, b: other } : undefined;
  }
  const a = still(slots?.a);
  const b = still(slots?.b);

  // Both ready, so that going from one to the other is instant.
  const current = !!find(playingId);
  const [loadA, loadB] = [current && a?.file.id !== playingId ? a?.file : undefined, current && b?.file.id !== playingId ? b?.file : undefined];
  useEffect(() => prefetchVersion(loadA), [loadA]);
  useEffect(() => prefetchVersion(loadB), [loadB]);

  return {
    a,
    b,
    all,
    onId: on?.file.id,
    has: (fileId: string) => !!find(fileId),
    /** What to count the beats of a file with: a stem's measured tempo is a guess, its version's is better. */
    tempoIn: (file: TrackVersion | undefined): Timed | undefined => {
      const x = find(file?.id);
      return x && file ? ((x.stem && !surelyTimed(file) && madeFor(file)) || file) : undefined;
    },
    /** This one is about to play: unless they were picked, it takes the place of the one that wasn't on. */
    heard: (fileId: string) => {
      // (Asked again: it may have been picked just now.)
      if (!slots || useSlots.getState()[songId]?.picked) return;
      const x = find(fileId);
      const next = !x || fileId === slots.a.file.id || fileId === slots.b.file.id ? slots : on?.file.id === slots.b.file.id ? { a: x, b: slots.b } : { a: slots.a, b: x };
      useSlots.setState({ [songId]: next });
    },
    /** The one X goes to: of the two, what isn't on. */
    other: (): Heard | undefined => (a && b ? (on?.file.id === a.file.id ? b : a) : undefined),
    /** One of the two was pressed: from now on they only change when you change them. */
    hold: () => slots && useSlots.setState({ [songId]: slots }),
    put: (side: Side, fileId: string) => {
      const x = find(fileId);
      if (!slots || !x) return;
      const other = side === 'a' ? 'b' : 'a';
      // What's in the other one already: they change places.
      const rest = slots[other].file.id === fileId ? slots[side] : slots[other];
      useSlots.setState({ [songId]: { a: x, b: x, [other]: rest, picked: true } });
    },
    swap: () => slots && useSlots.setState({ [songId]: { a: slots.b, b: slots.a, picked: true } }),
  };
}

/**
 * "A v5 | B drums". Pressing one only means hearing it: what's in A and B stays. The arrow (on a phone: press the one
 * that's on, or hold) puts something else in it, and the button beside them swaps the two.
 */
export function ABSwitch({ ab, onHear }: { ab: AB; onHear: (x: Heard) => void }) {
  const { a, b } = ab;
  const quiet = useToolInk();
  const tinted = useContext(OnColor);
  if (!a || !b) return null;
  const pick = (side: Side) => {
    const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
    const now = side === 'a' ? a : b;
    const choose = (x: Heard) => {
      if (x.file.id === now.file.id) return;
      ab.put(side, x.file.id);
      // You were listening to this side: hear what's in it now.
      if (now.file.id === ab.onId && usePlayer.getState().playing) onHear(x);
    };
    ui.actions({
      title: `Put in ${side.toUpperCase()}`,
      actions: [
        ...ab.all.map(
          (x, i): SheetAction => ({
            label: x.title,
            icon: x.stem ? <Layers {...ic} /> : <AudioLines {...ic} />,
            selected: x.file.id === now.file.id,
            separatorBefore: x.stem && i > 0 && !ab.all[i - 1]!.stem,
            onPress: () => choose(x),
          }),
        ),
      ],
    });
  };
  const slot = (side: Side, x: Heard) => {
    const lit = x.file.id === ab.onId;
    const S = side.toUpperCase();
    return (
      <View style={[styles.slot, lit && { backgroundColor: LIT }]}>
        <Touchable
          onPress={() => {
            if (lit) return pointer ? undefined : pick(side);
            ab.hold();
            onHear(x);
          }}
          onLongPress={() => pick(side)}
          haptics
          hitSlop={{ top: 8, bottom: 8 }}
          accessibilityLabel={lit ? `${S}, ${x.name}, is on` : `Hear ${S}, ${x.name}`}
          accessibilityState={{ selected: lit }}
          hint={lit ? undefined : `Hear ${x.name} from the same beat${pointer ? '  X' : ''}`}
          style={[styles.name, pointer && { paddingRight: 2 }]}>
          <Text style={[styles.letter, { color: quiet }, lit && { color: colors.on }]}>{S}</Text>
          <Text numberOfLines={1} style={[styles.text, { color: quiet }, lit && { color: colors.text }]}>
            {x.name}
          </Text>
          <Flares version={x.file} bare color={lit ? colors.text : quiet} />
          {lit && !pointer ? <ChevronDown size={12} color={quiet} strokeWidth={2.2} /> : null}
        </Touchable>
        {pointer ? (
          <Touchable onPress={() => pick(side)} accessibilityLabel={`Change what's in ${S}`} hint={`Put another version or stem in ${S}`} style={styles.caret}>
            <ChevronDown size={11} color={quiet} strokeWidth={2.2} />
          </Touchable>
        ) : null}
      </View>
    );
  };
  return (
    <View style={styles.row}>
      <View style={[styles.pill, tinted && { backgroundColor: SHADE }]}>
        {slot('a', a)}
        {slot('b', b)}
      </View>
      <Touchable onPress={ab.swap} haptics hitSlop={{ top: 8, bottom: 8, left: 2, right: 6 }} accessibilityLabel="Swap A and B" hint={`Swap A and B: ${b.name} in A, ${a.name} in B`} style={styles.swap}>
        <ArrowLeftRight size={pointer ? 13 : 15} color={quiet} strokeWidth={2} />
      </Touchable>
    </View>
  );
}

const H = web && !isPhoneBrowser ? 22 : 28;
const LIT = '#2F2F35';
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  swap: { width: H + 2, height: H, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', height: H, borderRadius: H / 2, backgroundColor: colors.surface, flexShrink: 0 },
  slot: { flexDirection: 'row', alignItems: 'center', height: H, borderRadius: H / 2 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 5, height: H, paddingHorizontal: pointer ? 9 : 11 },
  caret: { height: H, paddingLeft: 3, paddingRight: 8, justifyContent: 'center' },
  letter: { fontFamily: fonts.bold, fontSize: pointer ? 11 : 12 },
  text: { fontFamily: fonts.medium, fontSize: pointer ? 12 : 12.5, maxWidth: pointer ? 130 : 92 },
});
