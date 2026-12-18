import type { Track } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Field, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const SAVE_AFTER_MS = 700;
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Could not save notes.');

async function save(track: Track, notes: string) {
  const updated = await api.updateTrack(track.id, { notes });
  useLibrary.getState().upsertTrack(updated);
}

/**
 * Free-form notes for the whole track (lyrics, mix to-dos, ideas): not pinned to a time.
 * Desktop: an inline text area that saves as you type. iPhone: tap to edit in a bottom sheet
 * (which rides above the keyboard).
 */
export function GeneralNotes({ track }: { track: Track }) {
  // Keyed by track so switching tracks in the same tab starts with a fresh editor.
  return web ? <InlineNotes key={track.id} track={track} /> : <TapToEditNotes track={track} />;
}

function InlineNotes({ track }: { track: Track }) {
  const [text, setText] = useState(track.notes ?? '');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const focused = useRef(false);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Take edits from other devices, unless you're mid-edit here.
  useEffect(() => {
    if (!focused.current && !dirty.current) setText(track.notes ?? '');
  }, [track.notes]);

  const flush = async (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    setStatus('saving');
    try {
      await save(track, value);
      setStatus('saved');
    } catch (e) {
      dirty.current = true;
      setStatus('idle');
      report(e);
    }
  };

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.title}>Notes</Text>
        <View style={{ flex: 1 }} />
        <Text style={styles.status}>{status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}</Text>
      </View>
      <Field
        multiline
        value={text}
        onChangeText={(v) => {
          setText(v);
          dirty.current = true;
          setStatus('idle');
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => void flush(v), SAVE_AFTER_MS);
        }}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          void flush(text);
        }}
        placeholder="Lyrics, mix to-dos, ideas… anything not tied to a moment in the track."
        style={styles.area}
      />
    </View>
  );
}

function TapToEditNotes({ track }: { track: Track }) {
  const notes = track.notes ?? '';
  const edit = async () => {
    const next = await ui.prompt({ title: 'Notes', initial: notes, placeholder: 'Lyrics, mix to-dos, ideas…', confirmLabel: 'Save', multiline: true });
    if (next === null || next === notes) return;
    try {
      await save(track, next);
    } catch (e) {
      report(e);
    }
  };
  return (
    <Touchable onPress={() => void edit()} style={styles.card} accessibilityLabel="Edit notes">
      {notes ? (
        <Text style={styles.body} numberOfLines={12}>
          {notes}
        </Text>
      ) : (
        <Text style={[styles.body, { color: colors.textFaint }]}>Add notes: lyrics, mix to-dos, ideas…</Text>
      )}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  title: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textDim },
  status: { fontSize: 11, color: colors.textFaint },
  area: { minHeight: 96, paddingTop: 10, paddingBottom: 10, lineHeight: 19, textAlignVertical: 'top' },
  card: { padding: 14, borderRadius: 12, backgroundColor: colors.surface },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
});
