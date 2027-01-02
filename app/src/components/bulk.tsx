// Actions on many songs at once (select mode in the library and collections, desktop and phone).
import { autoStatus, type Track, TRACK_STATUSES, type TrackStatus } from '@shared/types';
import { Check, CircleDot, CloudUpload, FileArchive, FileDown, GitMerge, ImageIcon, Layers, ListPlus, Merge, Minus, Play, Plus, RotateCw, Tag as TagIcon, Trash2, UserRound } from 'lucide-react-native';
import { useMemo } from 'react';
import { Platform, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { isLocalId } from '@/lib/localLibrary';
import { canSaveMany } from '@/lib/saveFile';
import { zipSongs } from '@/lib/zipSongs';
import { thisDevice } from '@/lib/uploadTo';
import { useDownloads } from '@/stores/downloads';
import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type MenuDialog, type SheetAction, ui } from '@/stores/ui';
import { colors, tints } from '@/theme';
import { EditTags, saveFiles, withStems } from './actions';
import { collectionMenu, openAddToCollection } from './collections';
import { favoriteAction } from './favorites';
import { moveToCloud } from './localSongs';
import { patchAll, tracksOf } from './patchAll';
import { Text, Touchable } from './primitives';
import { openProducers, producerMenu } from './producers';
import { QueueAddIcon } from './QueueIcon';
import { queueSongs } from './queue';
import { folderActions } from './saveToFolder';
import { SheetScroll } from './SheetScroll';
import { StatusIcon } from './StatusIcon';
import { openSongInfo, openBulkSongInfo } from './SongInfo';
import { openCombinePicker, openManyToSong } from './stems';
import { KEPT, KEPT_MANY, toastDeleted } from './trash';

const web = Platform.OS === 'web';
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');
const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

export const openBulkStatus = (ids: string[]) => ui.menu(bulkStatusMenu(ids));

function bulkStatusMenu(ids: string[]): MenuDialog {
  const set = (status: TrackStatus | 'auto') =>
    void patchAll(ids, (t) => ({
      optimistic: status === 'auto' ? { ...t, status: autoStatus(t.versionCount, t.currentVersion?.durationMs), statusAuto: true } : { ...t, status, statusAuto: false },
      body: { status },
    }));
  return {
    kind: 'actions',
    title: 'Status',
    subtitle: songs(ids.length),
    actions: [
      { label: 'Automatic', icon: <RotateCw size={17} color={colors.textDim} strokeWidth={1.8} />, onPress: () => set('auto') },
      ...TRACK_STATUSES.map((s, i) => ({ label: s.label, icon: <StatusIcon status={s.id} size={18} strokeWidth={1.8} />, separatorBefore: i === 0, onPress: () => set(s.id) })),
    ],
  };
}

const bulkTagMenu = (ids: string[]): MenuDialog => ({ kind: 'custom', title: `Tags · ${songs(ids.length)}`, render: () => <BulkTagPicker ids={ids} /> });
export const openBulkTags = (ids: string[]) => ui.menu(bulkTagMenu(ids));

/** Each tag shows ✓ when every picked song has it, – when some do. Tapping adds it to all (or takes it off all). */
function BulkTagPicker({ ids }: { ids: string[] }) {
  const tags = useLibrary((s) => s.tags);
  const all = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const tracks = useMemo(() => ids.map((id) => findTrack({ tracks: all, stems }, id)).filter((t): t is Track => !!t), [ids, all, stems]);
  const toggle = (tagId: string) => {
    const all = tracks.every((t) => t.tagIds.includes(tagId));
    void patchAll(ids, (t) => {
      const has = t.tagIds.includes(tagId);
      if (all ? !has : has) return null;
      const tagIds = all ? t.tagIds.filter((x) => x !== tagId) : [...t.tagIds, tagId];
      return { optimistic: { ...t, tagIds }, body: { tagIds } };
    });
  };
  const create = async () => {
    const name = await ui.prompt({ title: 'New tag', placeholder: 'e.g. Jazz, Chill, Needs mix', confirmLabel: 'Create' });
    if (!name) return;
    try {
      const tag = await api.createTag(name, tints[tags.length % tints.length]!);
      useLibrary.getState().upsertTag(tag);
      await patchAll(ids, (t) => ({ optimistic: { ...t, tagIds: [...t.tagIds, tag.id] }, body: { tagIds: [...t.tagIds, tag.id] } }));
    } catch (e) {
      report(e);
    }
  };
  const ic = { size: web ? 15 : 20, color: colors.text, strokeWidth: 2 };
  return (
    <>
    <SheetScroll max={web ? 380 : 420} reserve={58}>
      <TagRow label="New tag" icon={<Plus {...ic} strokeWidth={1.6} />} onPress={create} />
      {tags.map((t) => {
        const n = tracks.filter((x) => x.tagIds.includes(t.id)).length;
        return (
          <TagRow
            key={t.id}
            label={t.name}
            icon={<View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.color, margin: 5 }} />}
            mark={n && n === tracks.length ? <Check {...ic} /> : n ? <Minus {...ic} color={colors.textDim} /> : null}
            onPress={() => toggle(t.id)}
          />
        );
      })}
    </SheetScroll>
    <EditTags />
    </>
  );
}

function TagRow({ label, icon, mark, onPress }: { label: string; icon: React.ReactNode; mark?: React.ReactNode; onPress: () => void }) {
  return (
    <Touchable onPress={onPress} haptics style={{ flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 14, paddingVertical: web ? 6 : 12, paddingHorizontal: web ? 4 : 0 }}>
      <View style={web ? { transform: [{ scale: 0.8 }] } : undefined}>{icon}</View>
      <Text variant={web ? 'body' : 'label'} style={{ flex: 1 }}>
        {label}
      </Text>
      {mark}
    </Touchable>
  );
}

/** Asks first; resolves true once the songs are gone. */
export async function bulkDelete(ids: string[]): Promise<boolean> {
  const n = ids.length;
  const here = ids.filter(isLocalId).length;
  const ok = await ui.confirm({
    title: `Delete ${songs(n)}?`,
    message: `This removes ${n === 1 ? 'it' : 'them'}, with every version${withStems(ids)}, from every device. ${here ? `${here === n ? (n === 1 ? 'It is' : 'They are') : `${here} of them ${here === 1 ? 'is' : 'are'}`} only on ${thisDevice}. ` : ''}${n === 1 ? KEPT : KEPT_MANY}`,
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!ok) return false;
  await deleteSongs(ids);
  return true;
}

/** Without asking (that happened). They're kept in Recently deleted. */
export async function deleteSongs(ids: string[]) {
  // A song takes its stems with it, so a stem picked along with its song needs no delete of its own.
  const goes = tracksOf(ids).filter((t) => !t.parentId || !ids.includes(t.parentId)).map((t) => t.id);
  const results = await Promise.allSettled(goes.map((id) => api.deleteTrack(id)));
  const player = usePlayer.getState();
  let failed: unknown;
  results.forEach((r, i) => {
    const id = goes[i]!;
    if (r.status === 'rejected') return void (failed = r.reason);
    if (player.queue[player.index]?.trackId === id) player.stop();
    useLibrary.getState().removeTrack(id);
  });
  useDownloads.getState().sync();
  if (failed) report(failed);
  else toastDeleted(`Deleted ${songs(ids.length)}`, goes);
}

/** Phone only: keep them all on the device, or (if they already are) let them go back to streaming. */
export function bulkDownload(ids: string[]) {
  const dl = useDownloads.getState();
  const tracks = tracksOf(ids).filter((t) => !isLocalId(t.id));
  if (!tracks.length) return ui.toast(`Already on ${thisDevice}`);
  const allOffline = tracks.every((t) => dl.modeFor(t) === 'offline');
  for (const t of tracks) dl.setMode(t.id, allOffline ? 'cloud' : 'offline');
  ui.toast(allOffline ? `Removed ${songs(tracks.length)} from this device` : `Downloading ${songs(tracks.length)}`);
}

/** With shuffle on this starts anywhere in the picked songs, like Play on a list. */
export const bulkPlay = (ids: string[]) => void usePlayer.getState().playTracks(ids);

/**
 * Right-click on picked songs: everything that makes sense for many at once. `extra` adds the page's
 * own (e.g. Remove from this collection); `done` leaves select mode after a delete.
 */
export function openBulkMenu(ids: string[], { extra = [], done }: { extra?: SheetAction[]; done?: () => void } = {}) {
  const tracks = tracksOf(ids);
  if (!tracks.length) return;
  const n = tracks.length;
  const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
  const lib = useLibrary.getState();
  // Songs with stems of their own can't become stems or versions of something else.
  const movable = tracks.filter((t) => !t.parentId && !lib.stems.some((s) => s.parentId === t.id));
  const here = tracks.filter((t) => isLocalId(t.id));
  const actions: SheetAction[] = [
    { label: `Play ${songs(n)}`, icon: <Play {...ic} />, onPress: () => bulkPlay(ids) },
    { label: 'Add to queue', icon: <QueueAddIcon {...ic} />, onPress: () => queueSongs(ids) },
    ...favoriteAction(ids),
    { label: web ? 'Add to collection' : 'Add to collection…', quick: 'Add to', icon: <ListPlus {...ic} />, submenu: () => collectionMenu(ids), onPress: () => openAddToCollection(ids), separatorBefore: true },
    { label: web ? 'Tags' : 'Tags…', quick: 'Tags', icon: <TagIcon {...ic} />, submenu: () => bulkTagMenu(ids), onPress: () => openBulkTags(ids) },
    { label: web ? 'Status' : 'Status…', quick: 'Status', icon: <CircleDot {...ic} />, submenu: () => bulkStatusMenu(ids), onPress: () => openBulkStatus(ids) },
    { label: web ? 'Produced by' : 'Produced by…', icon: <UserRound {...ic} />, submenu: () => producerMenu(ids), onPress: () => openProducers(ids) },
    { label: 'Song info & cover…', quick: 'Info', icon: <ImageIcon {...ic} />, onPress: () => (n === 1 ? openSongInfo(tracks[0]!) : openBulkSongInfo(ids)) },
    ...(here.length
      ? [{ label: here.length === n ? 'Upload to the cloud' : `Upload ${here.length} to the cloud`, icon: <CloudUpload {...ic} />, onPress: () => here.forEach(moveToCloud) }]
      : []),
    ...folderActions(tracks),
    ...(canSaveMany ? [{ label: `Save ${n === 1 ? 'file' : `${n} files`}…`, icon: <FileDown {...ic} />, onPress: () => void saveFiles(tracks) }] : []),
    { label: 'Download as a zip', icon: <FileArchive {...ic} />, onPress: () => void zipSongs(songs(n), tracks.map((t) => t.id)) },
  ];
  if (movable.length === n && n > 1) {
    actions.push({ label: 'Combine into one song…', icon: <Merge {...ic} />, onPress: () => openCombinePicker(tracks), separatorBefore: true });
  }
  if (movable.length === n) {
    actions.push(
      { label: 'Versions of another song…', icon: <GitMerge {...ic} />, onPress: () => openManyToSong(tracks, 'version'), separatorBefore: n === 1 },
      { label: 'Stems of another song…', icon: <Layers {...ic} />, onPress: () => openManyToSong(tracks, 'stem') },
    );
  }
  if (extra.length) actions.push(...extra.map((a, i) => (i === 0 ? { ...a, separatorBefore: true } : a)));
  actions.push({
    label: `Delete ${songs(n)}`,
    icon: <Trash2 {...ic} color={colors.danger} />,
    destructive: true,
    separatorBefore: true,
    onPress: () => void bulkDelete(ids).then((gone) => gone && done?.()),
  });
  ui.actions({ title: songs(n), actions });
}
