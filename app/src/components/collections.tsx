// Collections: a producer's beat pack, an artist's playlist. Create, add to, rename, share, delete.
import type { Collection, Track } from '@shared/types';
import { router } from 'expo-router';
import { Check, Circle, Link2, ListPlus, Pencil, Plus, Search, Trash2 } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { trackById, useLibrary } from '@/stores/library';
import { type SheetAction, ui, useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { Field, Text, Touchable } from './primitives';
import { openShareSheet } from './ShareSheet';

const web = Platform.OS === 'web';
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');

export const collectionById = (id: string) => useLibrary.getState().collections.find((c) => c.id === id);
export const useCollection = (id: string | undefined) => useLibrary((s) => s.collections.find((c) => c.id === id));

/** The collection's tracks in its order (stems included; deleted ones dropped). */
export function useCollectionTracks(c: Collection | undefined): Track[] {
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  if (!c) return [];
  const byId = new Map([...tracks, ...stems].map((t) => [t.id, t]));
  return c.trackIds.map((id) => byId.get(id)).filter((t): t is Track => !!t);
}

export const songCount = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

export async function createCollection(trackIds: string[] = [], open = true): Promise<Collection | null> {
  const name = await ui.prompt({ title: 'New collection', placeholder: 'e.g. For Zack, Summer tape', confirmLabel: 'Create' });
  if (!name?.trim()) return null;
  try {
    const c = await api.createCollection(name.trim(), trackIds);
    useLibrary.getState().upsertCollection(c);
    if (trackIds.length) ui.toast(`Added to ${c.name}`);
    if (open) router.push(`/collections/${c.id}`);
    return c;
  } catch (e) {
    report(e);
    return null;
  }
}

async function save(c: Collection, patch: { name?: string; trackIds?: string[] }) {
  // Optimistic: lists and counts update at once.
  useLibrary.getState().upsertCollection({ ...c, ...patch, updatedAt: Date.now() });
  try {
    useLibrary.getState().upsertCollection(await api.updateCollection(c.id, patch));
  } catch (e) {
    useLibrary.getState().upsertCollection(c);
    report(e);
  }
}

export async function addToCollection(c: Collection, trackIds: string[]) {
  const fresh = trackIds.filter((id) => !c.trackIds.includes(id));
  if (!fresh.length) return ui.toast(`Already in ${c.name}`);
  await save(c, { trackIds: [...c.trackIds, ...fresh] });
  ui.toast(`Added to ${c.name}`);
}

export const removeFromCollection = (c: Collection, trackId: string) => save(c, { trackIds: c.trackIds.filter((id) => id !== trackId) });

export const moveInCollection = (c: Collection, trackId: string, dir: -1 | 1) => {
  const ids = [...c.trackIds];
  const i = ids.indexOf(trackId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  return save(c, { trackIds: ids });
};

/** "Add to collection…" for one or more tracks. */
export function openAddToCollection(trackIds: string[]) {
  const { collections } = useLibrary.getState();
  const one = trackIds.length === 1 ? trackById(trackIds[0]!) : undefined;
  ui.actions({
    title: 'Add to collection',
    subtitle: one?.title,
    actions: [
      ...collections.map<SheetAction>((c) => {
        const inIt = trackIds.every((id) => c.trackIds.includes(id));
        return {
          label: c.name,
          icon: inIt ? <Check {...ic} /> : <ListPlus {...ic} />,
          selected: inIt,
          onPress: () => void addToCollection(c, trackIds),
        };
      }),
      { label: 'New collection…', icon: <Plus {...ic} />, separatorBefore: collections.length > 0, onPress: () => void createCollection(trackIds, false) },
    ],
  });
}

export async function renameCollection(c: Collection) {
  const name = await ui.prompt({ title: 'Rename collection', initial: c.name, confirmLabel: 'Save' });
  if (name?.trim() && name.trim() !== c.name) await save(c, { name: name.trim() });
}

export async function deleteCollection(c: Collection) {
  const ok = await ui.confirm({
    title: `Delete “${c.name}”?`,
    message: 'The songs stay in your library. Share links to this collection stop working.',
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!ok) return;
  try {
    await api.deleteCollection(c.id);
    useLibrary.getState().removeCollection(c.id);
    if (useUi.getState().path === `/collections/${c.id}`) {
      if (web) router.replace('/');
      else if (router.canGoBack()) router.back();
    }
  } catch (e) {
    report(e);
  }
}

export function openCollectionActions(c: Collection, extra: SheetAction[] = []) {
  ui.actions({
    title: c.name,
    subtitle: songCount(c.trackIds.length),
    actions: [
      ...extra,
      { label: 'Share…', icon: <Link2 {...ic} />, onPress: () => openShareSheet(c.id, c.name, 'pack') },
      { label: 'Rename', icon: <Pencil {...ic} />, onPress: () => void renameCollection(c) },
      { label: 'Delete', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => void deleteCollection(c) },
    ],
  });
}

/** A 2×2 of the first covers (or one cover / a monogram tile when there are fewer). */
export function CollectionCover({ collection, size }: { collection: Collection; size: number }) {
  const tracks = useCollectionTracks(collection);
  const radius = Math.round(size * 0.16);
  if (tracks.length >= 4) {
    const half = size / 2;
    return (
      <View style={{ width: size, height: size, borderRadius: radius, overflow: 'hidden', flexDirection: 'row', flexWrap: 'wrap' }}>
        {tracks.slice(0, 4).map((t) => (
          <Cover key={t.id} title={t.title} url={t.coverUrl} size={half} radius={0} />
        ))}
      </View>
    );
  }
  const lead = tracks[0]?.coverUrl ? tracks[0] : null;
  return <Cover title={lead?.title ?? collection.name} url={lead?.coverUrl} size={size} radius={radius} />;
}

/** Pick several songs at once to add to a collection. */
export function openAddSongs(c: Collection) {
  ui.custom({ title: `Add to ${c.name}`, width: 360, render: () => <AddSongs collectionId={c.id} /> });
}

function AddSongs({ collectionId }: { collectionId: string }) {
  const tracks = useLibrary((s) => s.tracks);
  const c = useCollection(collectionId);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return tracks.filter((t) => !query || t.title.toLowerCase().includes(query)).slice(0, 300);
  }, [tracks, q]);
  if (!c) return null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const size = web ? 13 : 15;
  return (
    <View style={{ gap: 8, paddingTop: 2 }}>
      <View style={{ justifyContent: 'center' }}>
        <Field value={q} onChangeText={setQ} placeholder="Search songs" autoFocus={web} style={{ paddingLeft: 30 }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 10 }}>
          <Search size={13} color={colors.textFaint} strokeWidth={2} />
        </View>
      </View>
      <ScrollView style={{ maxHeight: web ? 340 : 400 }} keyboardShouldPersistTaps="handled">
        {list.map((t) => {
          const already = c.trackIds.includes(t.id);
          const on = already || picked.includes(t.id);
          return (
            <Touchable
              key={t.id}
              disabled={already}
              onPress={() => toggle(t.id)}
              accessibilityState={{ checked: on, disabled: already }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 5 : 7, opacity: already ? 0.45 : 1 }}>
              <Cover title={t.title} url={t.coverUrl} size={web ? 26 : 34} radius={5} />
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.medium, fontSize: size, color: colors.text }}>
                {t.title}
              </Text>
              {on ? <Check size={web ? 15 : 19} color={colors.accent} strokeWidth={2.4} /> : <Circle size={web ? 15 : 19} color={colors.textFaint} strokeWidth={1.6} />}
            </Touchable>
          );
        })}
        {!list.length ? <Text variant="caption" style={{ paddingVertical: 12 }}>No songs match.</Text> : null}
      </ScrollView>
      <Touchable
        disabled={!picked.length}
        onPress={() => {
          ui.dismiss();
          void addToCollection(c, picked);
        }}
        style={{ height: web ? 32 : 44, borderRadius: web ? 8 : 22, alignItems: 'center', justifyContent: 'center', backgroundColor: picked.length ? colors.accent : colors.surface }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: size, color: picked.length ? colors.accentText : colors.textFaint }}>
          {picked.length ? `Add ${songCount(picked.length)}` : 'Choose songs'}
        </Text>
      </Touchable>
    </View>
  );
}
