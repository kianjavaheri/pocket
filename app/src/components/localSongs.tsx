// Songs kept only on this device: choosing where new songs go, and moving one to the cloud later.
import type { Track } from '@shared/types';
import { router } from 'expo-router';
import { CloudUpload, Laptop, Smartphone } from 'lucide-react-native';
import { Platform } from 'react-native';

import { isLocalId } from '@/lib/localLibrary';
import type { UploadSource } from '@/lib/source';
import { thisDevice, type UploadTo, useUploadTo } from '@/lib/uploadTo';
import { trackById } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui, useUi } from '@/stores/ui';
import { setOnMoved, useUploads } from '@/stores/uploads';
import { colors } from '@/theme';
import { replaceTrackInTabs } from './desktop/tabs';
import { closeTrackSheetIfOpen, openTrackSheet } from './TrackSheet';

const web = Platform.OS === 'web';
const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
export const DeviceIcon = web ? Laptop : Smartphone;

/** Add picked or dropped files, wherever the owner's setting says they go. `onAdded` runs once they're queued. */
export function addSongs(sources: UploadSource[], onAdded?: () => void) {
  if (!sources.length) return;
  const add = (local: boolean) => {
    useUploads.getState().enqueue(sources, { local });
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

export function chooseUploadTo() {
  const { to, set } = useUploadTo.getState();
  ui.actions({
    title: 'Add new songs to',
    subtitle: `Songs kept only on ${thisDevice} don't play on your other devices and can't be shared.`,
    actions: (['cloud', 'device', 'ask'] as const).map((k) => ({ label: UPLOAD_TO_LABELS[k], selected: to === k, onPress: () => set(k) })),
  });
}

/** Upload a song that's only here. A stem brings its whole song along, so they stay together. */
export function moveToCloud(track: Track) {
  const song = isLocalId(track.parentId) ? trackById(track.parentId!) : undefined;
  useUploads.getState().moveToCloud(song ?? track);
}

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

// The song has a new id in the cloud: the player, tabs and open pages follow it.
setOnMoved((oldId, track, versions) => {
  const p = usePlayer.getState();
  if (p.queue.some((q) => q.trackId === oldId)) {
    usePlayer.setState({
      queue: p.queue.map((q) => (q.trackId === oldId ? { ...q, trackId: track.id, version: versions.get(q.version.id) ?? track.currentVersion ?? q.version } : q)),
      loop: p.loop?.trackId === oldId ? { ...p.loop, trackId: track.id } : p.loop,
    });
  }
  if (web) replaceTrackInTabs(oldId, track.id);
  if (useUi.getState().path === `/track/${oldId}`) router.replace(`/track/${track.id}`);
  else if (closeTrackSheetIfOpen(oldId)) openTrackSheet(track.id);
});
