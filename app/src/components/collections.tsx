// Collections: a producer's beat pack, an artist's playlist. Create, add to, rename, share, delete.
import { type Collection, type Track, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { router } from 'expo-router';
import { ArrowDownToLine, ArrowUpToLine, Check, Circle, FileArchive, GripVertical, Hash, ImageIcon, Link2, Minus, Pencil, Plus, Search, Trash2 } from 'lucide-react-native';
import { type ReactNode, useMemo, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { moveTo } from '@/lib/libraryView';
import { zipSongs } from '@/lib/zipSongs';
import { awaySong, trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type MenuDialog, type SheetAction, ui, useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { coverMenu, EditableCover, pickCover } from './coverEdit';
import { useCoverColor } from './desktop/coverColor';
import { canFavorite, FAVORITES, FavoritesCover, favoritesOf, setFavorite, useFavorites } from './favorites';
import { tracksOf } from './patchAll';
import { Field, Text, Touchable } from './primitives';
import { SheetScroll } from './SheetScroll';
import { openShareSheet } from './ShareSheet';
import { StatusIcon } from './StatusIcon';
import { statusLabel, tempoKeyText } from './trackBits';

const web = Platform.OS === 'web';
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');

export const collectionById = (id: string) => useLibrary.getState().collections.find((c) => c.id === id);
export const useCollection = (id: string | undefined) => useLibrary((s) => (id === FAVORITES ? favoritesOf(s.tracks) : s.collections.find((c) => c.id === id)));

/** The collection's tracks in its order (stems included; deleted ones dropped). The ones only on another device have `onlyOn`. */
export function useCollectionTracks(c: Collection | undefined): Track[] {
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const away = useLibrary((s) => s.deviceSongs);
  if (!c) return [];
  const byId = new Map([...away.filter((d) => !d.hidden).map(awaySong), ...tracks, ...stems].map((t) => [t.id, t]));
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

/** False when the server said no (already undone and reported). */
async function save(c: Collection, patch: { name?: string; trackIds?: string[] }): Promise<boolean> {
  // Optimistic: lists and counts update at once.
  useLibrary.getState().upsertCollection({ ...c, ...patch, updatedAt: Date.now() });
  try {
    useLibrary.getState().upsertCollection(await api.updateCollection(c.id, patch));
    return true;
  } catch (e) {
    useLibrary.getState().upsertCollection(c);
    report(e);
    return false;
  }
}

export async function addToCollection(c: Collection, trackIds: string[]) {
  const fresh = trackIds.filter((id) => !c.trackIds.includes(id));
  if (!fresh.length) return ui.toast(`Already in ${c.name}`);
  if (c.id === FAVORITES) return void setFavorite(fresh, true);
  if (await save(c, { trackIds: [...c.trackIds, ...fresh] })) ui.toast(`Added to ${c.name}`);
}

export const removeFromCollection = (c: Collection, trackId: string) => removeTracksFromCollection(c, [trackId]);
export const removeTracksFromCollection = (c: Collection, trackIds: string[]): Promise<unknown> =>
  c.id === FAVORITES ? setFavorite(trackIds, false) : save(c, { trackIds: c.trackIds.filter((id) => !trackIds.includes(id)) });

let sending: Promise<unknown> = Promise.resolve();
const latest = new Map<string, number>();
/**
 * Which songs are in it, in order. It shows at once; changes are sent one after another, and only a collection's last
 * answer counts, so several quick ones can't end in an older state.
 */
function setSongs(id: string, trackIds: string[]) {
  const c = collectionById(id);
  if (!c || trackIds.join() === c.trackIds.join()) return;
  useLibrary.getState().upsertCollection({ ...c, trackIds, updatedAt: Date.now() });
  const mine = (latest.get(id) ?? 0) + 1;
  latest.set(id, mine);
  const last = () => latest.get(id) === mine;
  sending = sending.then(async () => {
    if (!last()) return;
    try {
      const saved = await api.updateCollection(id, { trackIds });
      if (last()) useLibrary.getState().upsertCollection(saved);
    } catch (e) {
      if (last()) void useLibrary.getState().refresh();
      report(e);
    }
  });
}

/** New order for the songs shown. */
export function orderCollection(id: string, shown: string[]) {
  const c = collectionById(id);
  // Songs this device doesn't know (yet) keep their place at the end.
  if (c) setSongs(id, [...shown.filter((x) => c.trackIds.includes(x)), ...c.trackIds.filter((x) => !shown.includes(x))]);
}

/** Put a song at any spot. `shown`: the songs as listed. `drag`: the phone's page for dragging them. */
export function openMoveInCollection(c: Collection, t: Track, shown: string[], drag?: () => void) {
  const at = shown.indexOf(t.id);
  const last = shown.length - 1;
  const go = (index: number) => orderCollection(c.id, moveTo(shown, t.id, index));
  const choose = async () => {
    const answer = await ui.prompt({ title: 'Move to number', placeholder: `1 to ${shown.length}`, confirmLabel: 'Move', numeric: true });
    if (!answer) return;
    const n = Number(answer);
    if (!Number.isInteger(n) || n < 1) return ui.toast(`Type a number from 1 to ${shown.length}.`);
    go(n - 1);
  };
  ui.actions({
    title: `Move “${t.title}”`,
    subtitle: `Now ${at + 1} of ${shown.length}`,
    actions: [
      ...(at > 0 ? [{ label: 'To the top', icon: <ArrowUpToLine {...ic} />, onPress: () => go(0) }] : []),
      ...(at < last ? [{ label: 'To the bottom', icon: <ArrowDownToLine {...ic} />, onPress: () => go(last) }] : []),
      { label: 'To a number…', icon: <Hash {...ic} />, onPress: () => void choose() },
      ...(drag ? [{ label: 'Drag songs into order', icon: <GripVertical {...ic} />, separatorBefore: true, onPress: drag }] : []),
    ],
  });
}

/** Which collections the songs are in, to change that. It stays open, so they can go in several. */
export const collectionMenu = (trackIds: string[]): MenuDialog => ({
  kind: 'custom',
  title: trackIds.length > 1 ? `Add ${songCount(trackIds.length)} to` : 'Add to collection',
  width: 280,
  render: () => <CollectionPicker trackIds={trackIds} />,
});
export const openAddToCollection = (trackIds: string[]) => ui.menu(collectionMenu(trackIds));

const ART = web ? 34 : 46;
function CollectionPicker({ trackIds }: { trackIds: string[] }) {
  const all = useLibrary((s) => s.collections);
  // The last one changed goes first in the library. Not in here, or a row would jump away from under the pointer.
  const [order] = useState(() => new Map(all.map((c, i) => [c.id, i])));
  const collections = useMemo(() => [...all].sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1)), [all, order]);
  const favorites = useFavorites();
  const songs = useMemo(() => tracksOf(trackIds).filter(canFavorite).length === trackIds.length, [trackIds]);
  const toggle = (c: Collection, inIt: boolean) =>
    c.id === FAVORITES ? void setFavorite(trackIds, !inIt) :
    setSongs(c.id, inIt ? c.trackIds.filter((id) => !trackIds.includes(id)) : [...c.trackIds, ...trackIds.filter((id) => !c.trackIds.includes(id))]);
  return (
    <SheetScroll max={web ? 380 : 460}>
      <PickerRow title="New collection" art={<View style={{ width: ART, height: ART, borderRadius: Math.round(ART * 0.16), alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceHigh }}><Plus size={web ? 16 : 22} color={colors.text} strokeWidth={1.8} /></View>} onPress={() => void createCollection(trackIds, false)} />
      {[...(songs ? [favorites] : []), ...collections].map((c) => {
        const n = trackIds.filter((id) => c.trackIds.includes(id)).length;
        const all = n === trackIds.length;
        return (
          <PickerRow
            key={c.id}
            title={c.name}
            about={n && !all ? `${n} of the ${trackIds.length} are in it` : songCount(c.trackIds.length)}
            art={<CollectionCover collection={c} size={ART} />}
            state={all ? 'in' : n ? 'some' : 'out'}
            onPress={() => toggle(c, all)}
          />
        );
      })}
    </SheetScroll>
  );
}

function PickerRow({ title, about, art, state, onPress }: { title: string; about?: string; art: ReactNode; state?: 'in' | 'some' | 'out'; onPress: () => void }) {
  return (
    <Touchable
      onPress={onPress}
      haptics
      hint=""
      accessibilityRole={state ? 'checkbox' : 'button'}
      accessibilityLabel={title}
      accessibilityState={state ? { checked: state === 'some' ? 'mixed' : state === 'in' } : undefined}
      style={{ flexDirection: 'row', alignItems: 'center', gap: web ? 10 : 14, paddingVertical: web ? 5 : 8, paddingHorizontal: web ? 4 : 0 }}>
      {art}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 16, color: colors.text }}>
          {title}
        </Text>
        {about ? <Text numberOfLines={1} style={{ fontSize: web ? 11.5 : 13, color: colors.textDim, marginTop: 1 }}>{about}</Text> : null}
      </View>
      {state ? <InCircle state={state} /> : null}
    </Touchable>
  );
}

/** Amber with a check: it's in there. Amber with a line: some of them are. */
function InCircle({ state }: { state: 'in' | 'some' | 'out' }) {
  const size = web ? 18 : 24;
  if (state === 'out') return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: colors.textFaint }} />;
  const Mark = state === 'in' ? Check : Minus;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.on }}>
      <Mark size={web ? 12 : 16} color={colors.accentText} strokeWidth={3} />
    </View>
  );
}

export async function renameCollection(c: Collection) {
  const name = await ui.prompt({ title: 'Rename collection', initial: c.name, confirmLabel: 'Save' });
  if (name?.trim() && name.trim() !== c.name) await save(c, { name: name.trim() });
}

/** A picture of its own, instead of its songs' covers. */
const changeCollectionCover = (c: Collection, remove = false) =>
  pickCover(c.id, async (img) => useLibrary.getState().upsertCollection(await (img ? api.uploadCollectionCover(c.id, img.body, img.type) : api.removeCollectionCover(c.id))), remove);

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
      ...(c.id === FAVORITES ? [] : [
      { label: 'Share…', icon: <Link2 {...ic} />, onPress: () => openShareSheet(c.id, c.name, 'pack') },
      { label: 'Rename', icon: <Pencil {...ic} />, onPress: () => void renameCollection(c) },
      { label: c.coverUrl ? 'Cover' : 'Add a cover…', opens: !!c.coverUrl, icon: <ImageIcon {...ic} />, onPress: () => coverMenu(!!c.coverUrl, (remove) => void changeCollectionCover(c, remove)) },
      ]),
      ...(c.trackIds.length ? [{ label: 'Download as a zip', icon: <FileArchive {...ic} />, onPress: () => void zipSongs(c.name, c.trackIds, true) }] : []),
      ...(c.id === FAVORITES ? [] : [{ label: 'Delete', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => void deleteCollection(c) }]),
    ],
  });
}

/** A big one is a picture, not a button. */
const coverRadius = (size: number) => (size < 90 ? Math.round(size * 0.16) : 10);

/** The color at the top of its page: that of its picture, or of its first song's. */
export const useCollectionColor = (c: Collection | undefined, tracks: Track[]) => {
  const first = tracks[0];
  const color = useCoverColor(c?.coverUrl || !first ? { title: c?.name ?? '', coverUrl: c?.coverUrl ?? null } : first);
  return c?.id === FAVORITES ? colors.on : color;
};

/** Its own picture, or a 2×2 of the first covers (one cover / a monogram tile when there are fewer). */
export function CollectionCover({ collection, size }: { collection: Collection; size: number }) {
  const tracks = useCollectionTracks(collection);
  const radius = coverRadius(size);
  if (collection.id === FAVORITES) return <FavoritesCover size={size} radius={radius} />;
  if (collection.coverUrl) return <Cover title={collection.name} url={collection.coverUrl} size={size} radius={radius} />;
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

/** On the collection's own page: click it to change the picture. (The favorites keep their star.) */
export function CollectionPageCover({ collection: c, size }: { collection: Collection; size: number }) {
  const cover = <CollectionCover collection={c} size={size} />;
  if (c.id === FAVORITES) return cover;
  return (
    <EditableCover id={c.id} has={!!c.coverUrl} change={(remove) => void changeCollectionCover(c, remove)} size={size} radius={coverRadius(size)}>
      {cover}
    </EditableCover>
  );
}

/** Play a collection from the top (or anywhere, with shuffle on). */
export function playCollection(c: Collection) {
  const ids = c.trackIds.filter((id) => trackById(id)?.currentVersion);
  if (ids.length) void usePlayer.getState().playTracks(ids, undefined, `/collections/${c.id}`);
  else ui.toast(c.trackIds.length ? `The songs in ${c.name} are only on another device.` : `${c.name} is empty.`);
}

/** Pick several songs at once to add to a collection. Desktop: a window over the page you can drag around. */
export function openAddSongs(c: Collection) {
  ui.custom({ title: `Add to ${c.name}`, panel: true, render: () => <AddSongs collectionId={c.id} /> });
}

function AddSongs({ collectionId }: { collectionId: string }) {
  const tracks = useLibrary((s) => s.tracks);
  const tags = useLibrary((s) => s.tags);
  const c = useCollection(collectionId);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<TrackStatus | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return tracks.filter((t) => (!query || t.title.toLowerCase().includes(query)) && (!status || t.status === status) && (!tag || t.tagIds.includes(tag)));
  }, [tracks, q, status, tag]);
  const statuses = useMemo(() => TRACK_STATUSES.filter((s) => tracks.some((t) => t.status === s.id)), [tracks]);
  if (!c) return null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const open = list.filter((t) => !c.trackIds.includes(t.id));
  const allPicked = open.length > 0 && open.every((t) => picked.includes(t.id));
  const pickAll = () => setPicked((p) => (allPicked ? p.filter((id) => !open.some((t) => t.id === id)) : [...new Set([...p, ...open.map((t) => t.id)])]));
  const size = web ? 13 : 15;
  const filters = (
    <>
      {statuses.map((s) => (
        <FilterChip key={s.id} label={s.label} icon={<StatusIcon status={s.id} size={web ? 12 : 14} color={status === s.id ? colors.accentText : undefined} strokeWidth={2.2} />} on={status === s.id} onPress={() => setStatus(status === s.id ? null : s.id)} />
      ))}
      {tags.length ? <View style={{ width: 1, height: 16, backgroundColor: colors.border, marginHorizontal: 2, alignSelf: 'center' }} /> : null}
      {tags.map((t) => (
        <FilterChip key={t.id} label={t.name} dot={t.color} on={tag === t.id} onPress={() => setTag(tag === t.id ? null : t.id)} />
      ))}
    </>
  );
  const rows = (
    <>
      {list.slice(0, 500).map((t) => {
        const already = c.trackIds.includes(t.id);
        const isPicked = !already && picked.includes(t.id);
        const meta = [t.status === 'none' ? null : statusLabel(t.status), tempoKeyText(t.currentVersion)].filter(Boolean).join(' · ');
        const markSize = web ? 16 : 20;
        return (
          <Touchable
            key={t.id}
            disabled={already}
            onPress={() => toggle(t.id)}
            accessibilityState={{ checked: already || isPicked, disabled: already }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 5 : 7, opacity: already ? 0.45 : 1 }}>
            <Cover title={t.title} url={t.coverUrl} size={web ? 30 : 34} radius={5} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: size, color: colors.text }}>
                {t.title}
              </Text>
              <Text numberOfLines={1} style={{ fontSize: web ? 11 : 12, color: colors.textFaint, marginTop: 1 }}>
                {already ? `Already in ${c.name}` : meta}
              </Text>
            </View>
            {already ? (
              <Check size={web ? 15 : 19} color={colors.textDim} strokeWidth={2.2} />
            ) : isPicked ? (
              <View
                style={{
                  width: markSize,
                  height: markSize,
                  borderRadius: markSize / 2,
                  backgroundColor: colors.accent,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Check size={web ? 11 : 13} color={colors.accentText} strokeWidth={3} />
              </View>
            ) : (
              <Circle size={markSize} color={colors.textFaint} strokeWidth={1.6} />
            )}
          </Touchable>
        );
      })}
      {!list.length ? (
        <Text variant="caption" style={{ paddingVertical: 12 }}>
          No songs match.
        </Text>
      ) : null}
    </>
  );
  return (
    <View style={{ gap: 10, paddingTop: 2, flex: web ? 1 : undefined, minHeight: 0 }}>
      <View style={{ justifyContent: 'center' }}>
        <Field value={q} onChangeText={setQ} placeholder="Search songs" autoFocus={web} style={{ paddingLeft: 30 }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 10 }}>
          <Search size={13} color={colors.textFaint} strokeWidth={2} />
        </View>
      </View>
      {statuses.length || tags.length ? (
        web ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{filters}</View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
            {filters}
          </ScrollView>
        )
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="caption" style={{ fontSize: web ? 11.5 : 13 }}>
          {songCount(list.length)}
          {picked.length ? ` · ${picked.length} picked` : ''}
        </Text>
        {open.length ? (
          <Touchable onPress={pickAll} hitSlop={8}>
            <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11.5 : 13, color: colors.textDim }}>{allPicked ? 'Unpick all' : `Pick all ${open.length}`}</Text>
          </Touchable>
        ) : null}
      </View>
      {web ? (
        // Room for the scrollbar so it doesn't sit on the checkmarks.
        <ScrollView style={{ flex: 1, minHeight: 120, marginRight: -6 }} contentContainerStyle={{ paddingRight: 16 }} keyboardShouldPersistTaps="handled">
          {rows}
        </ScrollView>
      ) : (
        <SheetScroll max={400} reserve={190}>
          {rows}
        </SheetScroll>
      )}
      <Touchable
        disabled={!picked.length}
        onPress={() => {
          ui.dismiss();
          void addToCollection(c, picked);
        }}
        style={{
          height: web ? 34 : 44,
          borderRadius: web ? 8 : 22,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: picked.length ? colors.accent : colors.surfaceHigh,
        }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: size, color: picked.length ? colors.accentText : colors.textDim }}>
          {picked.length ? `Add ${songCount(picked.length)}` : 'Choose songs'}
        </Text>
      </Touchable>
    </View>
  );
}

function FilterChip({ label, dot, icon, on, onPress }: { label: string; dot?: string; icon?: ReactNode; on: boolean; onPress: () => void }) {
  return (
    <Touchable
      onPress={onPress}
      haptics
      accessibilityState={{ selected: on }}
      style={{
        height: web ? 24 : 30,
        paddingHorizontal: web ? 9 : 12,
        borderRadius: web ? 12 : 15,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: on ? colors.accent : colors.surfaceHigh,
      }}>
      {icon ?? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot }} />}
      <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11.5 : 13, color: on ? colors.accentText : colors.text }}>{label}</Text>
    </Touchable>
  );
}
