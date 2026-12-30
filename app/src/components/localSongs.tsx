// Songs kept only on this device: choosing where new songs go, and moving one to the cloud later.
import { TRASH_DAYS, type Track } from '@shared/types';
import { router } from 'expo-router';
import { CloudUpload, Laptop, Smartphone } from 'lucide-react-native';
import { Platform } from 'react-native';

import { isDesktop } from '@/lib/desktop';
import { trackMerged } from '@/lib/exportWatcher';
import { isLocalId } from '@/lib/localLibrary';
import type { UploadSource } from '@/lib/source';
import { thisDevice, type UploadTo, useUploadTo } from '@/lib/uploadTo';
import { trackById, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui, useUi } from '@/stores/ui';
import { setOnMoved, useUploads } from '@/stores/uploads';
import { colors } from '@/theme';
import { replaceTrackInTabs } from './desktop/tabs';
import { madeForOpen } from './songStems';
import { closeTrackSheetIfOpen, openTrackSheet } from './TrackSheet';

const web = Platform.OS === 'web';
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
export const DeviceIcon = web ? Laptop : Smartphone;

/** Add picked or dropped files, wherever the owner's setting says they go. `onAdded` runs once they're queued. */
export function addSongs(sources: UploadSource[], onAdded?: () => void) {
  if (!sources.length) return;
  const add = (local: boolean) => {
    useUploads.getState().enqueue(sources, { local, madeFor: madeForOpen() });
    onAdded?.();
  };
  const { to } = useUploadTo.getState();
  if (to !== 'ask') return add(to === 'device');
  ui.actions({
    title: sources.length === 1 ? 'Add this song to…' : `Add ${sources.length} songs to…`,
    actions: [
      { label: 'The cloud, for all your devices', icon: <CloudUpload {...ic} />, onPress: () => add(false) },
      { label: `Only ${thisDevice}`, icon: <DeviceIcon {...ic} />, onPress: () => add(true) },
    ],
  });
}

export const UPLOAD_TO_LABELS: Record<UploadTo, string> = { cloud: 'The cloud', device: `Only ${thisDevice}`, ask: 'Ask each time' };

/** Upload a song that's only here. A stem brings its whole song along, so they stay together. */
export function moveToCloud(track: Track) {
  const song = isLocalId(track.parentId) ? trackById(track.parentId!) : undefined;
  useUploads.getState().moveToCloud(song ?? track);
}

/** The other way: out of the cloud, and only here from now on. */
export async function keepOnlyHere(track: Track) {
  const { stems, collections } = useLibrary.getState();
  const n = stems.filter((s) => s.parentId === track.id).length;
  const listed = collections.some((c) => c.trackIds.includes(track.id));
  const ok = await ui.confirm({
    title: `Keep “${track.title}” only on ${thisDevice}?`,
    message: [
      `Pocket brings ${track.versionCount > 1 ? `all ${track.versionCount} versions` : 'the file'}${n ? ` and ${n === 1 ? 'its stem' : `its ${n} stems`}` : ''} here, then takes the song out of the cloud.`,
      `Your other devices can’t play it anymore, and links you shared to it stop working.`,
      ...(listed ? ['It stays in its collections. There, your other devices show where it is.'] : []),
      ...(web && !isDesktop ? ['Clearing this browser’s data would delete it.'] : []),
      `The cloud copy stays in Recently deleted for ${TRASH_DAYS} days.`,
    ].join(' '),
    confirmLabel: 'Keep it only here',
  });
  if (ok) useUploads.getState().keepHere(track);
}

/** Why a song in a collection doesn't play here. */
export const explainAway = (track: Track) => ui.toast(`“${track.title}” is only on ${track.onlyOn}. To play it here, upload it to the cloud on that device.`);
export const awayLabel = (track: Track) => `Only on ${track.onlyOn}`;

export async function offerMoveToCloud(track: Track, title: string) {
  const ok = await ui.confirm({ title, message: `“${track.title}” is only on ${thisDevice}. Upload it to the cloud first.`, confirmLabel: 'Upload' });
  if (ok) moveToCloud(track);
}

/** What the "on this device" mark opens. */
export function openLocalActions(track: Track) {
  ui.actions({
    title: `Only on ${thisDevice}`,
    subtitle: "There's no copy in the cloud, so your other devices can't play it.",
    actions: [{ label: 'Upload to the cloud', icon: <CloudUpload {...ic} />, onPress: () => moveToCloud(track) }],
  });
}

// The song has a new id: the player, tabs, open pages and its files in the export folder follow it.
setOnMoved((oldId, track, versions) => {
  const p = usePlayer.getState();
  if (p.queue.some((q) => q.trackId === oldId)) {
    usePlayer.setState({
      queue: p.queue.map((q) => (q.trackId === oldId ? { ...q, trackId: track.id, version: versions.get(q.version.id) ?? track.currentVersion ?? q.version } : q)),
      loop: p.loop?.trackId === oldId ? { ...p.loop, trackId: track.id } : p.loop,
    });
  }
  if (web) replaceTrackInTabs(oldId, track.id);
  trackMerged(oldId, track.id);
  if (useUi.getState().path === `/track/${oldId}`) router.replace(`/track/${track.id}`);
  else if (closeTrackSheetIfOpen(oldId)) openTrackSheet(track.id);
});
