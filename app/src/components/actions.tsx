import { type Tag, type Track, type TrackVersion, versionTag } from '@shared/types';
import { router } from 'expo-router';
import {
  AudioLines,
  CloudOff,
  CloudDownload,
  FileArchive,
  CloudUpload,
  MoreHorizontal,
  ArrowUpRight,
  FolderInput,
  GitMerge,
  History,
  Layers,
  Link2,
  SquareArrowOutUpRight,
  ListPlus,
  Pencil,
  Play,
  Tag as TagIcon,
  Trash2,
  Upload,
  Check,
  CircleDot,
  FileDown,
  Plus,
  UserRound,
} from 'lucide-react-native';
import { Platform, StyleSheet, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { isDesktop } from '@/lib/desktop';
import { isLocalId } from '@/lib/localLibrary';
import { pickAudio } from '@/lib/pick';
import { saveSongFiles } from '@/lib/saveFile';
import { hasStems, zipSongs } from '@/lib/zipSongs';
import { thisDevice } from '@/lib/uploadTo';
import { useDownloads } from '@/stores/downloads';
import { useDroppedFiles } from '@/stores/droppedFiles';
import { findTrack, trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type MenuDialog, type SheetAction, ui, useUi } from '@/stores/ui';
import { useUploads } from '@/stores/uploads';
import { colors, tints } from '@/theme';
import { Text, Touchable } from './primitives';
import { openProducers, producerMenu } from './producers';
import { QueueAddIcon } from './QueueIcon';
import { queueSongs } from './queue';
import { folderActions } from './saveToFolder';
import { SheetScroll } from './SheetScroll';
import { openShareSheet } from './ShareSheet';
import { openSongInfo } from './SongInfo';
import { collectionMenu, openAddToCollection } from './collections';
import { closeTrackTab, useTabs } from './desktop/tabs';
import { favoriteAction } from './favorites';
import { awayLabel, DeviceIcon, keepOnlyHere, moveToCloud, offerMoveToCloud } from './localSongs';
import { madeForOf, setMadeFor, type SongStem } from './songStems';
import { makeOwnSong, mergeAsVersion, openMoveToSong, openTrack } from './stems';
import { openStatusPicker, statusLabel, statusMenu } from './trackBits';
import { openTagManager, TagColors } from './TagManager';
import { closeTrackSheetIfOpen } from './TrackSheet';
import { KEPT, toastDeleted } from './trash';

const web = Platform.OS === 'web';
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
const icDanger = { ...ic, color: colors.danger };

const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');

/** The share sheet: link, copy/share, and its options (downloads, comments, password, expiry). */
export function shareLink(id: string, title: string) {
  const track = trackById(id);
  if (track && isLocalId(id)) void offerMoveToCloud(track, 'Share this song?');
  else openShareSheet(id, title);
}

/**
 * A song's (or stem's) menu. On the phone the everyday ones are buttons across the top; what's rarely
 * needed is behind "More", so the list stays short. `extra`: the page's own, e.g. Remove from this collection.
 */
export function openTrackActions(track: Track, opts: { withPlay?: boolean; /** How it's played from a list, with the key for that. */ play?: Pick<SheetAction, 'onPress' | 'keys'>; extra?: SheetAction[] } = {}) {
  if (track.onlyOn) {
    // There's nothing here but its name: what the list it's in can do with it.
    return ui.actions({ title: track.title, subtitle: `${awayLabel(track)}. To play it here, upload it to the cloud on that device.`, actions: opts.extra ?? [] });
  }
  const dl = useDownloads.getState();
  const actions: SheetAction[] = [];

  if (opts.withPlay) {
    actions.push({ label: 'Play', icon: <Play {...ic} />, onPress: () => void usePlayer.getState().playTracks([track.id]), ...opts.play });
  }
  if (opts.extra) actions.push(...opts.extra);
  if (track.currentVersion) {
    actions.push({ label: 'Add to queue', icon: <QueueAddIcon {...ic} />, onPress: () => queueSongs([track.id]) });
    actions.push({
      label: 'Open in editor',
      icon: <AudioLines {...ic} />,
      onPress: () => {
        useDroppedFiles.setState({ song: track });
        useTabs.setState({ listening: false });
        closeTrackSheetIfOpen();
        router.push('/editor');
      },
    });
  }
  actions.push(
    ...favoriteAction([track.id]),
    { label: web ? 'Add to collection' : 'Add to collection…', quick: 'Add to', icon: <ListPlus {...ic} />, submenu: () => collectionMenu([track.id]), onPress: () => openAddToCollection([track.id]), separatorBefore: true },
    { label: 'Tags', quick: 'Tags', icon: <TagIcon {...ic} />, submenu: () => tagMenu(track), onPress: () => openTagPicker(track) },
    // Stems have no status.
    ...(track.parentId ? [] : [{ label: 'Status', detail: statusLabel(track.status), opens: true, icon: <CircleDot {...ic} />, submenu: () => statusMenu(track), onPress: () => openStatusPicker(track) }]),
    ...(web ? [{ label: 'Produced by', icon: <UserRound {...ic} />, submenu: () => producerMenu([track.id]), onPress: () => openProducers([track.id]) }] : []),
    { label: 'Share…', quick: 'Share', icon: <Link2 {...ic} />, onPress: () => shareLink(track.id, track.title) },
  );
  if (isLocalId(track.id)) {
    actions.push({ label: 'Upload to the cloud', quick: 'Upload', icon: <CloudUpload {...ic} />, onPress: () => moveToCloud(track) });
  } else if (dl.supported) {
    const vid = track.currentVersion?.id;
    const downloaded = vid ? !!dl.files[vid] : false;
    const downloading = vid ? dl.progress[vid] !== undefined || (dl.modeFor(track) === 'offline' && !dl.failed[vid]) : false;
    actions.push(
      downloaded || downloading
        ? { label: downloaded ? 'Remove download' : 'Cancel download', quick: downloaded ? 'Remove' : 'Cancel', icon: <CloudOff {...ic} />, onPress: () => dl.setMode(track.id, 'cloud') }
        : { label: 'Download', quick: 'Download', icon: <CloudDownload {...ic} />, onPress: () => dl.setMode(track.id, 'offline') },
    );
  }
  if (isDesktop) actions.push(...folderActions([track]));
  const song = track.parentId ? trackById(track.parentId) : undefined;
  if (song) {
    actions.push({ label: `Change to a version of ${song.title}`, icon: <GitMerge {...ic} />, onPress: () => void mergeAsVersion(track, song), separatorBefore: true });
  }
  actions.push(
    { label: 'Upload new version', icon: <Upload {...ic} />, onPress: () => uploadNewVersion(track), separatorBefore: true },
    { label: 'Rename, info & cover…', icon: <Pencil {...ic} />, onPress: () => openSongInfo(track) },
    ...(web ? [] : [{ label: 'Produced by…', icon: <UserRound {...ic} />, onPress: () => openProducers([track.id]) }]),
  );
  const more: SheetAction[] = [{ label: web ? 'Save file…' : 'Share file…', icon: <FileDown {...ic} />, onPress: () => void saveFiles([track]) }];
  if (!track.parentId && hasStems(track.id)) more.push({ label: 'Download with stems (zip)', icon: <FileArchive {...ic} />, onPress: () => void zipSongs(track.title, [track.id]) });
  if (track.parentId) {
    more.push(
      { label: 'Make its own song', icon: <ArrowUpRight {...ic} />, onPress: () => void makeOwnSong(track) },
      { label: 'Move to another song…', icon: <FolderInput {...ic} />, onPress: () => openMoveToSong(track, track.parentId) },
    );
  } else if (!useLibrary.getState().stems.some((x) => x.parentId === track.id)) {
    more.push(
      { label: 'File as a stem of…', icon: <Layers {...ic} />, onPress: () => openMoveToSong(track) },
      { label: 'Version of another song…', icon: <GitMerge {...ic} />, onPress: () => openMoveToSong(track, null, 'version') },
    );
  }
  if (!track.parentId && track.currentVersion && !isLocalId(track.id)) more.push({ label: `Keep only on ${thisDevice}…`, icon: <DeviceIcon {...ic} />, separatorBefore: true, onPress: () => void keepOnlyHere(track) });
  if (more.length === 1) actions.push(...more);
  else {
    const moreMenu = (): MenuDialog => ({ kind: 'actions', title: track.title, actions: more });
    actions.push({ label: 'More', opens: true, icon: <MoreHorizontal {...ic} />, submenu: moreMenu, onPress: () => ui.menu(moreMenu()) });
  }
  actions.push({ label: 'Delete', icon: <Trash2 {...icDanger} />, destructive: true, onPress: () => deleteTrack(track), separatorBefore: true });
  ui.actions({ title: track.title, subtitle: song ? `Stem of ${song.title}` : track.versionCount > 1 ? `${track.versionCount} versions` : undefined, actions });
}

/** A stem's menu, from its song's page. */
export function openStemActions(at: SongStem, versions: TrackVersion[], play: () => void) {
  const { stem, from } = at;
  const madeFor = (): MenuDialog => ({
    kind: 'actions',
    title: `${stem.title} was made for`,
    actions: [...versions]
      .sort((a, b) => b.versionNumber - a.versionNumber)
      .map((v) => ({ label: versionTag(v), selected: v.id === from.id, onPress: () => void setMadeFor(at, v) })),
  });
  openTrackActions(stem, {
    withPlay: true,
    play: { onPress: play },
    extra: [
      { label: 'Open', icon: <SquareArrowOutUpRight {...ic} />, onPress: () => openTrack(stem.id) },
      ...(versions.length > 1 ? [{ label: 'Made for', detail: versionTag(from), opens: true, icon: <History {...ic} />, submenu: madeFor, onPress: () => ui.menu(madeFor()) }] : []),
    ],
  });
}

/** Files that become stems of a song, for the version that's on. */
export async function addStems(song: Track, versions: TrackVersion[], on: TrackVersion | undefined) {
  const sources = await pickAudio(true);
  if (sources.length) useUploads.getState().enqueue(sources, { stemOf: song.id, madeFor: madeForOf(song, versions, on) });
}

/** Save (desktop) or share (iPhone) songs' files, with their song info written in. */
export async function saveFiles(tracks: Track[]) {
  try {
    const n = await saveSongFiles(tracks);
    if (n && web) ui.toast(n === 1 ? 'Saved' : `Saved ${n} files`);
  } catch (e) {
    report(e);
  }
}

/** " and its 3 stems" for a delete message: a song takes its stems with it. */
export function withStems(ids: string[]) {
  const n = useLibrary.getState().stems.filter((s) => s.parentId && ids.includes(s.parentId) && !ids.includes(s.id)).length;
  return n ? ` and ${ids.length === 1 ? 'its' : 'their'} ${n === 1 ? 'stem' : `${n} stems`}` : '';
}

export async function uploadNewVersion(track: Track) {
  const sources = await pickAudio(false);
  if (!sources.length) return;
  useUploads.getState().enqueue(sources, { trackId: track.id });
}

export async function saveTrackTitle(track: Track, next: string) {
  const title = next.trim();
  if (!title || title === track.title) return;
  useLibrary.getState().upsertTrack({ ...track, title });
  try {
    useLibrary.getState().upsertTrack(await api.updateTrack(track.id, { title }));
  } catch (e) {
    useLibrary.getState().upsertTrack(track);
    report(e);
  }
}

export async function renameTrack(track: Track) {
  const title = await ui.prompt({ title: 'Rename track', initial: track.title, confirmLabel: 'Save' });
  if (title) await saveTrackTitle(track, title);
}

async function deleteTrack(track: Track) {
  const ok = await ui.confirm({
    title: `Delete “${track.title}”?`,
    message: isLocalId(track.id)
      ? `It's only on ${thisDevice}, so this removes the only copy${withStems([track.id])}. ${KEPT}`
      : `This removes ${track.versionCount > 1 ? `all ${track.versionCount} versions` : 'the file'}${withStems([track.id])} from every device. ${KEPT}`,
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!ok) return;
  try {
    await api.deleteTrack(track.id);
    const player = usePlayer.getState();
    if (player.queue[player.index]?.trackId === track.id) player.stop();
    useLibrary.getState().removeTrack(track.id);
    useDownloads.getState().sync();
    if (closeTrackSheetIfOpen(track.id)) {
      // Closed interactive iOS Track sheet.
    } else if (useUi.getState().path === `/track/${track.id}`) {
      if (web) closeTrackTab(track.id);
      else if (router.canGoBack()) router.back();
    }
    toastDeleted(`Deleted “${track.title.length > 28 ? `${track.title.slice(0, 27)}…` : track.title}”`, [track.id]);
  } catch (e) {
    report(e);
  }
}

// ---------------------------------------------------------------- tags

const tagMenu = (track: Track): MenuDialog => ({ kind: 'custom', title: 'Tags', render: () => <TagPicker trackId={track.id} /> });
export const openTagPicker = (track: Track) => ui.menu(tagMenu(track));

function TagPicker({ trackId }: { trackId: string }) {
  const tags = useLibrary((s) => s.tags);
  const track = useLibrary((s) => findTrack(s, trackId));
  if (!track) return null;
  const toggle = async (tagId: string) => {
    const has = track.tagIds.includes(tagId);
    const tagIds = has ? track.tagIds.filter((t) => t !== tagId) : [...track.tagIds, tagId];
    useLibrary.getState().upsertTrack({ ...track, tagIds });
    try {
      useLibrary.getState().upsertTrack(await api.updateTrack(track.id, { tagIds }));
    } catch (e) {
      useLibrary.getState().upsertTrack(track);
      report(e);
    }
  };
  const create = async () => {
    const name = await ui.prompt({ title: 'New tag', placeholder: 'e.g. Jazz, Chill, Needs mix', confirmLabel: 'Create' });
    if (!name) return;
    try {
      const tag = await api.createTag(name, tints[tags.length % tints.length]!);
      useLibrary.getState().upsertTag(tag);
      const latest = trackById(trackId)!;
      useLibrary.getState().upsertTrack(await api.updateTrack(trackId, { tagIds: [...latest.tagIds, tag.id] }));
    } catch (e) {
      report(e);
    }
  };
  return (
    <>
      <SheetScroll max={web ? 380 : 420} reserve={EDIT_TAGS_H}>
      <Row label="New tag" icon={<Plus {...ic} />} onPress={create} />
      {tags.map((t) => (
        <Row
          key={t.id}
          label={t.name}
          icon={<View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.color, margin: 5 }} />}
          checked={track.tagIds.includes(t.id)}
          onPress={() => toggle(t.id)}
        />
      ))}
    </SheetScroll>
    <EditTags />
    </>
  );
}

const EDIT_TAGS_H = 58;
/** Under a list of tags to pick from. */
export function EditTags() {
  if (!useLibrary((s) => s.tags.length)) return null;
  return (
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: 4, paddingTop: web ? 3 : 4 }}>
      <Row label="Edit tags" icon={<Pencil {...ic} />} onPress={openTagManager} />
    </View>
  );
}

export function openTagActions(tagId: string) {
  const tag = useLibrary.getState().tags.find((t) => t.id === tagId);
  if (tag) ui.custom({ title: tag.name, render: () => <TagEditor tagId={tagId} /> });
}

/** Answers whether it worked. Shown right away, and put back if not. */
export async function saveTag(tag: Tag, change: { name?: string; color?: string }): Promise<boolean> {
  const { upsertTag } = useLibrary.getState();
  upsertTag({ ...tag, ...change });
  try {
    upsertTag(await api.updateTag(tag.id, change));
    return true;
  } catch (e) {
    upsertTag(tag);
    report(e);
    return false;
  }
}

export async function deleteTag(tag: Tag) {
  if (!(await ui.confirm({ title: `Delete tag “${tag.name}”?`, message: 'Songs stay; only the label is removed.', confirmLabel: 'Delete', destructive: true }))) return;
  await api.deleteTag(tag.id).then(() => useLibrary.getState().removeTag(tag.id), report);
}

function TagEditor({ tagId }: { tagId: string }) {
  const tag = useLibrary((s) => s.tags.find((t) => t.id === tagId));
  if (!tag) return null;
  return (
    <View>
      <View style={{ paddingVertical: web ? 8 : 14, paddingHorizontal: web ? 4 : 0 }}>
        <TagColors tag={tag} />
      </View>
      <Row
        label="Rename"
        icon={<Pencil {...ic} />}
        onPress={async () => {
          const name = await ui.prompt({ title: 'Rename tag', initial: tag.name, confirmLabel: 'Save' });
          if (name && name !== tag.name) void saveTag(tag, { name });
        }}
      />
      <Row label="Delete tag" icon={<Trash2 {...icDanger} />} onPress={() => void deleteTag(tag)} />
    </View>
  );
}

function Row({ label, sub, icon, checked, onPress }: { label: string; sub?: string; icon?: React.ReactNode; checked?: boolean; onPress: () => void }) {
  return (
    <Touchable onPress={onPress} haptics style={{ flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 14, paddingVertical: web ? 6 : 12, paddingHorizontal: web ? 4 : 0 }}>
      {icon ? <View style={web ? { transform: [{ scale: 0.8 }] } : undefined}>{icon}</View> : <View style={{ width: 20 }} />}
      <View style={{ flex: 1 }}>
        <Text variant={web ? 'body' : 'label'}>{label}</Text>
        {sub ? <Text variant="caption" style={{ fontSize: 13 }}>{sub}</Text> : null}
      </View>
      {checked ? <Check size={web ? 15 : 20} color={colors.text} strokeWidth={2} /> : null}
    </Touchable>
  );
}
