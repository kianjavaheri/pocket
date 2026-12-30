// Stems: parts of a song ("chowa_8 drums" under "chowa"). Filing, unfiling and review of maybes.
import type { Track, TrackVersion } from '@shared/types';
import { router } from 'expo-router';
import { Search } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, type TextInput, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { trackMerged } from '@/lib/exportWatcher';
import { isLocalId } from '@/lib/localLibrary';
import { replaceInCollections, trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui, useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { replaceTrackInTabs } from './desktop/tabs';
import { Button, Field, Text, Touchable } from './primitives';
import { SheetScroll } from './SheetScroll';
import type { SongStem } from './songStems';
import { closeTrackSheetIfOpen, openTrackSheet } from './TrackSheet';

const web = Platform.OS === 'web';
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');

export const stemCountLabel = (n: number) => `${n} ${n === 1 ? 'stem' : 'stems'}`;

export function openTrack(id: string) {
  if (!web && openTrackSheet(id)) return;
  router.push(`/track/${id}`);
}

/** Play a song's stems in order, starting at `index`. */
export const playStems = (stems: SongStem[], index: number) =>
  void usePlayer.getState().playTracks(
    stems.map((s) => s.stem.id),
    index,
    null,
    Object.fromEntries(stems.map((s) => [s.stem.id, s.file])),
  );

/** File a track under a song (or back out on its own) and update the library; throws on failure. */
async function applyParent(track: Track, parentId: string | null) {
  const t = await api.setTrackParent(track.id, parentId);
  if (t) useLibrary.getState().upsertTrack(t);
  else {
    // Folded into a stem with the same name: clear player if it was playing this id. (An open track
    // sheet closes itself once the song is gone.)
    const p = usePlayer.getState();
    if (p.queue[p.index]?.trackId === track.id) p.stop();
    useLibrary.getState().removeTrack(track.id);
  }
}

async function setParent(track: Track, parentId: string | null, done: string) {
  try {
    await applyParent(track, parentId);
    void useLibrary.getState().refresh();
    ui.toast(done);
  } catch (e) {
    report(e);
  }
}

/** Several songs filed as stems of one song. */
export async function fileManyUnder(tracks: Track[], song: Track) {
  const list = tracks.filter((t) => t.id !== song.id);
  let n = 0;
  try {
    for (const t of list) {
      await applyParent(t, song.id);
      n++;
    }
    ui.toast(`Filed ${n === 1 ? '1 song' : `${n} songs`} under ${song.title}`);
  } catch (e) {
    report(e);
  } finally {
    void useLibrary.getState().refresh();
  }
}

export const makeOwnSong = (stem: Track) => setParent(stem, null, 'Moved to your library');
export const fileUnder = (track: Track, song: Track) => setParent(track, song.id, `Filed under ${song.title}`);

/** Fold one track into a song; the library, player, tabs and open pages follow. Throws on failure. */
async function foldInto(track: Track, song: Track, title?: string): Promise<Track> {
  const merged = await api.mergeAsVersion(track.id, song.id, title);
  if (isLocalId(track.id)) await replaceInCollections(track.id, song.id, merged).catch(() => {});
  const lib = useLibrary.getState();
  // Upsert the merged song and re-point the player BEFORE removing the old track id so the player bar never blanks out.
  lib.upsertTrack(merged);
  usePlayer.getState().replaceTrack(track.id, merged);
  if (web) replaceTrackInTabs(track.id, song.id);
  trackMerged(track.id, song.id);
  lib.removeTrack(track.id);
  // Wherever it was open, show the song instead.
  const path = useUi.getState().path;
  if (path === `/track/${track.id}`) router.replace(`/track/${song.id}`);
  else if (closeTrackSheetIfOpen(track.id)) openTrackSheet(song.id);
  return merged;
}

/** "It's another version of that song": its versions move into the song and it disappears. */
export async function mergeAsVersion(track: Track, song: Track, title?: string) {
  await mergeManyAsVersions([track], song, title);
}

/** The other way: one version of a song becomes a stem of it, or a song of its own. */
export async function splitVersion(track: Track, v: TrackVersion, as: 'stem' | 'song') {
  try {
    const { from, made } = await api.splitVersion(track.id, v.id, as);
    const lib = useLibrary.getState();
    lib.upsertTrack(from);
    if (made) lib.upsertTrack(made);
    ui.toast(as === 'song' ? `${made?.title ?? 'It'} is its own song now` : made ? `${made.title} is a stem now` : 'Added to the stem of the same name');
  } catch (e) {
    report(e);
  } finally {
    void useLibrary.getState().refresh();
  }
}

/** Several tracks become versions of one song (named `title` if given). One at a time: each renumbers the song. */
export async function mergeManyAsVersions(tracks: Track[], song: Track, title?: string) {
  const list = tracks.filter((t) => t.id !== song.id);
  const clean = title?.trim();
  const rename = clean && clean !== song.title ? clean : undefined;
  let merged: Track | null = null;
  try {
    for (const [i, t] of list.entries()) merged = await foldInto(t, song, i === list.length - 1 ? rename : undefined);
    if (merged) ui.toast(list.length === 1 ? `Added as a version of ${merged.title}` : `${list.length} songs added as versions of ${merged.title}`);
  } catch (e) {
    report(e);
  } finally {
    void useLibrary.getState().refresh();
  }
}

/**
 * Several picked songs become one song with all their versions. The one whose name is picked keeps
 * its page; with a custom name, the oldest one does.
 */
export function openCombinePicker(tracks: Track[]) {
  if (tracks.length < 2) return;
  const titles = [...new Map(tracks.map((t) => [t.title.trim().toLowerCase(), t])).values()];
  openNamePicker({
    options: titles.slice(0, 6).map((t) => ({ title: t.title, hint: t.versionCount > 1 ? `${t.versionCount} versions` : '' })),
    confirmLabel: 'Combine',
    onConfirm: (name) => {
      const named = tracks.find((t) => t.title.trim().toLowerCase() === name.trim().toLowerCase());
      const target = named ?? [...tracks].sort((a, b) => a.createdAt - b.createdAt)[0]!;
      void mergeManyAsVersions(tracks, target, name);
    },
  });
}

/** Ask which title the combined song container should have (existing, added, or custom), then merge. */
export function openMergeNamePicker(track: Track, song: Track) {
  openManyAsVersionsPicker([track], song);
}

/** Name the song that picked tracks are joining: its own name, one of theirs, or a custom one. */
export function openManyAsVersionsPicker(tracks: Track[], song: Track) {
  const added = [...new Map(tracks.filter((t) => t.title.trim().toLowerCase() !== song.title.trim().toLowerCase()).map((t) => [t.title.trim().toLowerCase(), t])).values()];
  openNamePicker({
    options: [{ title: song.title, hint: 'Existing song' }, ...added.slice(0, 5).map((t) => ({ title: t.title, hint: 'Added song' }))],
    confirmLabel: 'Merge versions',
    onConfirm: (name) => void mergeManyAsVersions(tracks, song, name),
  });
}

interface NameOptionSpec {
  title: string;
  hint: string;
}

function openNamePicker({ options, confirmLabel, onConfirm }: { options: NameOptionSpec[]; confirmLabel: string; onConfirm: (title: string) => void }) {
  ui.custom({
    title: 'Name this song',
    centered: true,
    width: 400,
    render: () => (
      <NamePicker
        options={options}
        confirmLabel={confirmLabel}
        onConfirm={(chosenTitle) => {
          ui.dismiss();
          onConfirm(chosenTitle);
        }}
        onCancel={() => ui.dismiss()}
      />
    ),
  });
}

function NamePicker({
  options,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  options: NameOptionSpec[];
  confirmLabel: string;
  onConfirm: (title: string) => void;
  onCancel: () => void;
}) {
  const [choice, setChoice] = useState<number | 'custom'>(0);
  const [custom, setCustom] = useState('');
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const chosen = choice === 'custom' ? custom.trim() : (options[choice]?.title ?? '');
  const submit = () => {
    if (!chosen) return;
    onConfirm(chosen);
  };

  return (
    <View style={{ gap: 10 }}>
      <Text variant="caption" style={{ fontSize: web ? 12.5 : 14, lineHeight: web ? 18 : 20 }}>
        Choose the song’s name. Each version keeps its own file name inside.
      </Text>
      <View style={{ gap: 6, marginTop: 2 }}>
        {options.map((o, i) => (
          <NameOption key={`${i}:${o.title}`} label={o.title} hint={o.hint} active={choice === i} onPress={() => setChoice(i)} />
        ))}
        <Touchable
          onPress={() => {
            setChoice('custom');
            setTimeout(() => inputRef.current?.focus(), 0);
          }}
          style={[styles.option, choice === 'custom' && styles.optionOn]}>
          <View style={styles.optionRow}>
            <Radio on={choice === 'custom'} />
            <Text style={styles.optionLabel}>Custom name</Text>
          </View>
          <View style={{ paddingLeft: 24, marginTop: 8 }}>
            <Field
              ref={inputRef}
              value={custom}
              onFocus={() => setChoice('custom')}
              onChangeText={(v) => {
                setCustom(v);
                if (choice !== 'custom') setChoice('custom');
              }}
              onSubmitEditing={submit}
              placeholder="e.g. 2gether"
              returnKeyType="done"
              style={{ height: web ? 34 : 42, fontSize: web ? 13 : 15 }}
            />
          </View>
        </Touchable>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
        <Button size={web ? 'sm' : 'md'} title="Cancel" variant="secondary" onPress={onCancel} />
        <Button size={web ? 'sm' : 'md'} title={confirmLabel} onPress={submit} disabled={!chosen} />
      </View>
    </View>
  );
}

function NameOption({ label, hint, active, onPress }: { label: string; hint: string; active: boolean; onPress: () => void }) {
  return (
    <Touchable onPress={onPress} style={[styles.option, active && styles.optionOn]}>
      <View style={styles.optionRow}>
        <Radio on={active} />
        <Text numberOfLines={1} style={[styles.optionLabel, { flex: 1 }]}>
          {label}
        </Text>
        <Text style={{ fontSize: web ? 11 : 12.5, color: colors.textFaint }}>{hint}</Text>
      </View>
    </Touchable>
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <View style={[styles.radio, on && { borderColor: colors.text }]}>
      {on ? <View style={styles.radioDot} /> : null}
    </View>
  );
}

export function versionOfSuggestion(track: Track) {
  const song = track.suggestedParentId ? trackById(track.suggestedParentId) : undefined;
  if (song) openMergeNamePicker(track, song);
}

export function confirmSuggestion(track: Track) {
  const song = track.suggestedParentId ? trackById(track.suggestedParentId) : undefined;
  if (song) void fileUnder(track, song);
}
export const dismissSuggestion = (track: Track) => setParent(track, null, 'Kept as its own song');

/** Pick the song several tracks belong to: as its stems, or as more versions of it. */
export function openManyToSong(tracks: Track[], as: 'stem' | 'version') {
  const n = tracks.length;
  ui.custom({
    title: as === 'version' ? `${n} songs: versions of…` : `${n} songs: stems of…`,
    width: 340,
    render: () => (
      <SongPicker
        exclude={tracks.map((t) => t.id)}
        onPick={(song) => {
          if (as === 'version') openManyAsVersionsPicker(tracks, song);
          else void fileManyUnder(tracks, song);
        }}
      />
    ),
  });
}

/** Pick the song a track (or stem) belongs to: as a stem, or as another version of it. */
export function openMoveToSong(track: Track, currentSongId?: string | null, as: 'stem' | 'version' = 'stem') {
  ui.custom({
    title: as === 'version' ? 'Version of…' : track.parentId ? 'Move stem to…' : 'Stem of…',
    width: 340,
    render: () => (
      <SongPicker
        exclude={[track.id, as === 'stem' ? (currentSongId ?? '') : '']}
        onPick={(song) => {
          if (as === 'version') openMergeNamePicker(track, song);
          else void fileUnder(track, song);
        }}
      />
    ),
  });
}

function SongPicker({ exclude, onPick }: { exclude: string[]; onPick: (song: Track) => void }) {
  const tracks = useLibrary((s) => s.tracks);
  const [q, setQ] = useState('');
  /** As tall as with all songs in it, whatever is typed. */
  const [tall, setTall] = useState(0);
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return tracks.filter((t) => !exclude.includes(t.id) && (!query || t.title.toLowerCase().includes(query))).slice(0, 200);
  }, [tracks, q, exclude]);
  return (
    <View style={{ gap: 8, paddingTop: 2 }}>
      <View style={{ justifyContent: 'center' }}>
        <Field value={q} onChangeText={setQ} placeholder="Search songs" autoFocus={web} style={{ paddingLeft: 30 }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 10 }}>
          <Search size={13} color={colors.textFaint} strokeWidth={2} />
        </View>
      </View>
      <View onLayout={(e) => setTall(Math.max(tall, e.nativeEvent.layout.height))} style={{ minHeight: tall }}>
        <SheetScroll max={web ? 320 : 380} reserve={54}>
          {list.map((t) => (
            <Touchable
              key={t.id}
              onPress={() => {
                ui.dismiss();
                onPick(t);
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 5 : 7 }}>
              <Cover title={t.title} url={t.coverUrl} size={web ? 26 : 34} radius={5} />
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.text }}>
                {t.title}
              </Text>
            </Touchable>
          ))}
          {!list.length ? <Text variant="caption" style={{ paddingVertical: 12 }}>No songs match.</Text> : null}
        </SheetScroll>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  option: {
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 11,
    paddingVertical: web ? 9 : 12,
    backgroundColor: 'transparent',
  },
  optionOn: {
    borderColor: '#45454C',
    backgroundColor: colors.surfaceHigh,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  optionLabel: {
    fontFamily: fonts.medium,
    fontSize: web ? 13 : 15,
    color: colors.text,
  },
  radio: {
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.textFaint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.text,
  },
});
