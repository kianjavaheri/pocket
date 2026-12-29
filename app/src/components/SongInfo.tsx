// Song details: cover, title, artist, producer, vocals, album, genre, year. For one song or many at once.
// They show on the lock screen and car displays, and are written into downloaded MP3 and WAV files.
import { joinProducers, type Track } from '@shared/types';
import { ImageIcon, Trash2 } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Platform, type ScrollView, StyleSheet, View } from 'react-native';
import { create } from 'zustand';

import { api, ApiError, type TrackPatch } from '@/lib/api';
import { pickImage } from '@/lib/pick';
import { findTrack, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { NO_PRODUCERS } from './patchAll';
import { Button, Field, Text } from './primitives';
import { asKnown } from './producers';
import { SheetScroll } from './SheetScroll';

const web = Platform.OS === 'web';
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');
const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

type Key = 'title' | 'artist' | 'album' | 'genre' | 'year' | 'producer' | 'vocalist';
const FIELDS: { key: Key; label: string; placeholder: string }[] = [
  { key: 'title', label: 'Title', placeholder: 'Song name' },
  { key: 'artist', label: 'Artist', placeholder: 'Who made it' },
  { key: 'producer', label: 'Producer', placeholder: 'Who produced it (commas for more)' },
  { key: 'vocalist', label: 'Vocals', placeholder: 'Who sings or raps on it' },
  { key: 'album', label: 'Album', placeholder: 'Album, EP or pack' },
  { key: 'genre', label: 'Genre', placeholder: 'e.g. Trap, R&B' },
  { key: 'year', label: 'Year', placeholder: String(new Date().getFullYear()) },
];

const valueOf = (t: Track, k: Key) => (k === 'year' ? (t.year ? String(t.year) : '') : (t[k] ?? ''));

/** One song: everything, title included. */
/** The song whose cover is being changed from its page. */
export const useCoverBusy = create<{ id: string | null }>(() => ({ id: null }));

async function changeCover(track: Track, remove = false) {
  try {
    const img = remove ? null : await pickImage();
    if (!img && !remove) return;
    useCoverBusy.setState({ id: track.id });
    useLibrary.getState().upsertTrack(await (img ? api.uploadCover(track.id, img.body, img.type) : api.removeCover(track.id)));
  } catch (e) {
    report(e);
  } finally {
    useCoverBusy.setState({ id: null });
  }
}

/** Pressing and holding the cover on a song's page. Without a cover it goes straight to choosing one. */
export function openCoverMenu(track: Track) {
  if (!track.coverUrl) return void changeCover(track);
  ui.actions({
    title: 'Cover',
    actions: [
      { label: 'Choose another picture…', icon: <ImageIcon size={20} color={colors.text} strokeWidth={1.6} />, onPress: () => void changeCover(track) },
      { label: 'Remove cover', icon: <Trash2 size={20} color={colors.danger} strokeWidth={1.6} />, destructive: true, separatorBefore: true, onPress: () => void changeCover(track, true) },
    ],
  });
}

export function openSongInfo(track: Track) {
  ui.custom({ title: 'Song info', centered: true, width: 440, render: () => <SongInfo ids={[track.id]} /> });
}

/** Many songs: the fields they share. A field left as "Mixed" stays as each song has it. */
export function openBulkSongInfo(ids: string[]) {
  if (ids.length === 1) {
    const t = findTrack(useLibrary.getState(), ids[0]);
    if (t) openSongInfo(t);
    return;
  }
  ui.custom({ title: `Song info · ${songs(ids.length)}`, centered: true, width: 440, render: () => <SongInfo ids={ids} /> });
}

function SongInfo({ ids }: { ids: string[] }) {
  const all = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const tracks = useMemo(() => ids.map((id) => findTrack({ tracks: all, stems }, id)).filter((t): t is Track => !!t), [ids, all, stems]);
  const single = tracks.length === 1 ? tracks[0]! : null;
  const keys = FIELDS.filter((f) => single || f.key !== 'title');

  // What's typed so far; a field nobody touched isn't sent (so "Mixed" values survive).
  const [initial] = useState(() =>
    Object.fromEntries(keys.map((f) => [f.key, tracks.every((t) => valueOf(t, f.key) === valueOf(tracks[0]!, f.key)) ? valueOf(tracks[0]!, f.key) : null])),
  );
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(keys.map((f) => [f.key, initial[f.key] ?? ''])));
  const [touched, setTouched] = useState<Set<Key>>(new Set());
  const [saving, setSaving] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const rowY = useRef<Partial<Record<Key, number>>>({});
  const fieldsY = useRef(0);
  /** Phone: once the keyboard is up and the sheet has shrunk, bring the field being typed in into view. */
  const reveal = (k: Key) => {
    if (web) return;
    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, fieldsY.current + (rowY.current[k] ?? 0) - 40), animated: true }), 320);
  };

  const yearText = values.year?.trim() ?? '';
  const yearOk = !touched.has('year') || yearText === '' || /^\d{4}$/.test(yearText);
  const titleOk = !single || !touched.has('title') || !!values.title?.trim();

  const set = (k: Key, v: string) => {
    setValues((s) => ({ ...s, [k]: k === 'year' ? v.replace(/\D/g, '').slice(0, 4) : v }));
    setTouched((s) => new Set(s).add(k));
  };

  const save = async () => {
    if (!yearOk || !titleOk) return;
    const patch: Pick<TrackPatch, 'title' | 'artist' | 'album' | 'genre' | 'year' | 'producer' | 'vocalist'> = {};
    for (const k of touched) {
      const v = values[k]?.trim() ?? '';
      if (k === 'year') patch.year = v ? Number(v) : null;
      else if (k === 'title') patch.title = v;
      else if (k === 'producer' || k === 'vocalist') patch[k] = joinProducers(asKnown(v));
      else patch[k] = v || null;
    }
    if (!Object.keys(patch).length) return ui.dismiss();
    setSaving(true);
    const lib = useLibrary.getState();
    // Show it right away; put a song back if the server says no.
    for (const t of tracks) lib.upsertTrack({ ...t, ...patch, title: patch.title || t.title });
    ui.dismiss();
    const results = await Promise.allSettled(tracks.map((t) => api.updateTrack(t.id, patch)));
    let failed: unknown;
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') lib.upsertTrack(r.value);
      else {
        lib.upsertTrack(tracks[i]!);
        failed = r.reason;
      }
    });
    if (failed) report(failed);
    else if (patch.producer && results.some((r) => r.status === 'fulfilled' && r.value.producer === undefined)) ui.toast(NO_PRODUCERS);
    else if (tracks.length > 1) ui.toast(`Updated ${songs(tracks.length)}`);
  };

  const chooseCover = async () => {
    const img = await pickImage();
    if (!img) return;
    setCoverBusy(true);
    try {
      const done = await Promise.all(tracks.map((t) => api.uploadCover(t.id, img.body, img.type)));
      for (const t of done) useLibrary.getState().upsertTrack(t);
    } catch (e) {
      report(e);
    } finally {
      setCoverBusy(false);
    }
  };
  const removeCover = async () => {
    setCoverBusy(true);
    try {
      const done = await Promise.all(tracks.filter((t) => t.coverUrl).map((t) => api.removeCover(t.id)));
      for (const t of done) useLibrary.getState().upsertTrack(t);
    } catch (e) {
      report(e);
    } finally {
      setCoverBusy(false);
    }
  };

  if (!tracks.length) return <Text variant="caption">These songs were deleted.</Text>;
  const anyCover = tracks.some((t) => t.coverUrl);
  const first = tracks[0]!;
  const sameCover = tracks.every((t) => t.coverUrl === first.coverUrl);

  return (
    <View>
      <SheetScroll ref={scroll} max={web ? 500 : 520} reserve={62}>
        <View style={styles.coverRow}>
          {single || sameCover ? (
            <Cover title={single ? values.title || first.title : first.title} url={first.coverUrl} size={web ? 76 : 88} radius={8} />
          ) : (
            <View style={[styles.mixed, { width: web ? 76 : 88, height: web ? 76 : 88 }]}>
              <Text variant="caption">Mixed</Text>
            </View>
          )}
          <View style={{ flex: 1, gap: 8 }}>
            <Button
              size={web ? 'sm' : 'md'}
              variant="secondary"
              title={anyCover ? (single ? 'Change cover' : 'Cover for all') : single ? 'Add cover' : 'Cover for all'}
              loading={coverBusy}
              onPress={() => void chooseCover()}
            />
            {anyCover ? (
              <Button size={web ? 'sm' : 'md'} variant="ghost" title={single ? 'Remove cover' : 'Remove covers'} disabled={coverBusy} onPress={() => void removeCover()} />
            ) : null}
          </View>
        </View>

        <View style={{ gap: web ? 10 : 12, marginTop: 16 }} onLayout={(e) => void (fieldsY.current = e.nativeEvent.layout.y)}>
          {keys.map((f) => {
            const mixed = initial[f.key] === null && !touched.has(f.key);
            const bad = (f.key === 'year' && !yearOk) || (f.key === 'title' && !titleOk);
            return (
              <View key={f.key} style={styles.fieldRow} onLayout={(e) => void (rowY.current[f.key] = e.nativeEvent.layout.y)}>
                <Text style={styles.label}>{f.label}</Text>
                <Field
                  value={values[f.key]}
                  onChangeText={(v) => set(f.key, v)}
                  onFocus={() => reveal(f.key)}
                  placeholder={mixed ? 'Mixed' : f.placeholder}
                  keyboardType={f.key === 'year' ? 'number-pad' : 'default'}
                  autoCapitalize={f.key === 'year' ? 'none' : 'words'}
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={() => void save()}
                  maxLength={f.key === 'year' ? 4 : 200}
                  style={[{ flex: 1 }, bad && { borderColor: colors.danger }]}
                />
              </View>
            );
          })}
        </View>

        <Text variant="caption" style={{ marginTop: 14, fontSize: web ? 12 : 13, lineHeight: web ? 17 : 18 }}>
          Shown on the lock screen and in the car, and saved into downloaded MP3 and WAV files. The producer and vocals are only shown in Pocket.
        </Text>
      </SheetScroll>

      {/* Always in reach, below the part that scrolls. */}
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <Button size={web ? 'sm' : 'md'} title="Cancel" variant="secondary" onPress={() => ui.dismiss()} />
        <Button size={web ? 'sm' : 'md'} title="Save" loading={saving} disabled={!yearOk || !titleOk} onPress={() => void save()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  coverRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  mixed: { borderRadius: 8, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  fieldRow: { flexDirection: web ? 'row' : 'column', alignItems: web ? 'center' : 'stretch', gap: web ? 10 : 6 },
  label: { width: web ? 60 : undefined, fontFamily: fonts.medium, fontSize: web ? 12.5 : 13, color: colors.textDim },
});
