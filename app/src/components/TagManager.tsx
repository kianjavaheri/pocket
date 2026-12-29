import { Plus, Trash2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import type { Tag } from '@shared/types';

import { api } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, tints } from '@/theme';
import { deleteTag, openTagActions, saveTag } from './actions';
import { Field, IconButton, Text, Touchable } from './primitives';
import { SheetScroll } from './SheetScroll';

const web = Platform.OS === 'web';
/** With a mouse and a keyboard everything is changed right in the list. */
const inPlace = web && !isPhoneBrowser;

export function openTagManager() {
  ui.custom({ title: 'Edit tags', centered: inPlace, width: inPlace ? 400 : undefined, render: () => (inPlace ? <TagTable /> : <TagList />) });
}

const nextTint = () => tints[useLibrary.getState().tags.length % tints.length]!;
const make = (name: string) => api.createTag(name, nextTint()).then(useLibrary.getState().upsertTag, (e: Error) => ui.toast(e.message));

export async function createTag() {
  const name = await ui.prompt({ title: 'New tag', placeholder: 'e.g. Jazz, Chill, Needs mix', confirmLabel: 'Create' });
  if (name) void make(name);
}

function useCounts() {
  const tracks = useLibrary((s) => s.tracks);
  return useMemo(() => {
    const m: Record<string, number> = {};
    for (const t of tracks) for (const id of t.tagIds) m[id] = (m[id] ?? 0) + 1;
    return m;
  }, [tracks]);
}

function TagTable() {
  const tags = useLibrary((s) => s.tags);
  const counts = useCounts();
  /** The tag whose colors are out. */
  const [open, setOpen] = useState<string | null>(null);
  const [fresh, setFresh] = useState('');
  const add = () => {
    const name = fresh.trim();
    setFresh('');
    if (name) void make(name);
  };
  // Enter: done, from wherever you are. (Leaving a field saves it.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      // On a button (reached with Tab) it presses that.
      if (e.key !== 'Enter' || e.isComposing || (el && el.tagName !== 'INPUT' && el !== document.body)) return;
      e.preventDefault();
      e.stopPropagation();
      el?.blur();
      ui.dismiss();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <View style={{ marginHorizontal: -6 }}>
      <SheetScroll max={440}>
        {tags.map((t) => (
          <TagRow key={t.id} tag={t} count={counts[t.id] ?? 0} open={open === t.id} onOpen={() => setOpen(open === t.id ? null : t.id)} />
        ))}
      </SheetScroll>
      <View style={[styles.row, tags.length ? styles.last : null]}>
        <View style={styles.dotButton}>
          <Plus size={15} color={colors.textDim} strokeWidth={2} />
        </View>
        <Field value={fresh} onChangeText={setFresh} onBlur={add} placeholder="New tag" aria-label="New tag" style={styles.name} />
      </View>
    </View>
  );
}

function TagRow({ tag, count, open, onOpen }: { tag: Tag; count: number; open: boolean; onOpen: () => void }) {
  const [name, setName] = useState(tag.name);
  const save = () => {
    const next = name.trim();
    if (!next) setName(tag.name);
    else if (next !== tag.name) void saveTag(tag, { name: next }).then((ok) => ok || setName(tag.name));
  };
  return (
    <View>
      <View style={styles.row}>
        <Touchable onPress={onOpen} aria-expanded={open} accessibilityLabel={`Color of ${tag.name}`} style={styles.dotButton}>
          <View style={[styles.dot, { backgroundColor: tag.color }]} />
        </Touchable>
        <Field value={name} onChangeText={setName} onBlur={save} aria-label={`Name of ${tag.name}`} style={styles.name} />
        <Text variant="caption" style={{ color: colors.textFaint }}>
          {count}
        </Text>
        <IconButton label={`Delete ${tag.name}`} size={28} onPress={() => void deleteTag(tag).then(openTagManager)}>
          <Trash2 size={14} color={colors.textDim} strokeWidth={1.9} />
        </IconButton>
      </View>
      {open ? (
        <View style={styles.colors}>
          <TagColors tag={tag} />
        </View>
      ) : null}
    </View>
  );
}

export function TagColors({ tag }: { tag: Tag }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: web ? 8 : 14 }}>
      {tints.map((c) => (
        <Touchable key={c} onPress={() => void saveTag(tag, { color: c })} haptics accessibilityLabel={`Color ${c}`} hint="">
          <View style={[styles.swatch, { backgroundColor: c, borderColor: c === tag.color ? colors.text : 'transparent' }]} />
        </Touchable>
      ))}
    </View>
  );
}

/** On a phone: each tag opens what can be changed about it. */
function TagList() {
  const tags = useLibrary((s) => s.tags);
  const counts = useCounts();
  const row = { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 } as const;
  return (
    <SheetScroll max={420}>
      <Touchable haptics onPress={createTag} style={row}>
        <Plus size={20} color={colors.text} strokeWidth={1.6} />
        <Text variant="label">New tag</Text>
      </Touchable>
      {tags.map((t) => (
        <Touchable key={t.id} onPress={() => openTagActions(t.id)} style={row}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.color, margin: 6 }} />
          <Text variant="label" style={{ flex: 1 }}>
            {t.name}
          </Text>
          <Text variant="caption">{counts[t.id] ?? 0}</Text>
        </Touchable>
      ))}
      {!tags.length ? (
        <Text variant="caption" style={{ paddingVertical: 6, lineHeight: 18 }}>
          Tags help you sort ideas — try “Jazz”, “Needs vocals”, or “Send to Leo”.
        </Text>
      ) : null}
    </SheetScroll>
  );
}

const SWATCH = web ? 20 : 30;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingRight: 2 },
  last: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: 6, paddingTop: 6, height: 44 },
  dotButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7 },
  name: { flex: 1, minWidth: 0, height: 30, fontSize: 13.5, paddingHorizontal: 8, backgroundColor: 'transparent', borderColor: 'transparent' },
  colors: { paddingLeft: 44, paddingTop: 4, paddingBottom: 10 },
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2, borderWidth: 2 },
});
