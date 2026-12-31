// What the phone's Profile and Settings pages and the desktop settings window share.
import type { StorageUse, Track } from '@shared/types';

import { useEffect, useState } from 'react';

import { api } from '@/lib/api';
import { isLocalId } from '@/lib/localLibrary';
import { useOutbox } from '@/lib/outbox';
import { thisDevice } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import type { RepeatMode } from '@/stores/player';
import { ui } from '@/stores/ui';

export const REPEAT_OPTIONS: { id: RepeatMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'one', label: 'This song' },
  { id: 'all', label: 'The whole list' },
];

export const fmtBytes = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`);

const sizeOf = (tracks: Track[]) => tracks.reduce((s, t) => s + (t.currentVersion?.sizeBytes ?? 0), 0);

/** How many songs there are and what they take up, in the cloud and only on this device. */
export function storageOf(tracks: Track[]) {
  const here = tracks.filter((t) => isLocalId(t.id));
  return { tracks: tracks.length, cloudBytes: sizeOf(tracks) - sizeOf(here) + useLibrary.getState().projectBytes, here: here.length, hereBytes: sizeOf(here) };
}

/** "412 MB of 1 GB". Old versions, stems, covers and Recently deleted count: that's known once the server said so. */
export function useCloudStorage(tracks: Track[]): string {
  const known = useAuth((s) => s.user?.storageLimit);
  const [exact, setExact] = useState<StorageUse | null>(null);
  useEffect(() => {
    let alive = true;
    api.storage().then((s) => alive && setExact(s), () => {});
    return () => {
      alive = false;
    };
  }, [tracks]);
  const limit = exact ? exact.limit : known;
  const used = fmtBytes(exact?.used ?? storageOf(tracks).cloudBytes);
  return limit ? `${used} of ${fmtBytes(limit).replace('.00', '')}` : used;
}

export async function renameMe() {
  const name = await ui.prompt({ title: 'Display name', initial: useAuth.getState().user?.displayName, confirmLabel: 'Save' });
  if (!name) return;
  try {
    useAuth.getState().setUser(await api.updateMe(name));
  } catch {
    ui.toast('Could not update name.');
  }
}

export async function askToSignOut() {
  const { here } = storageOf(useLibrary.getState().tracks);
  const { waiting } = useOutbox.getState();
  const local = here
    ? `${here === 1 ? '1 song is' : `${here} songs are`} only on ${thisDevice}. ${here === 1 ? 'It stays' : 'They stay'} here and ${here === 1 ? 'comes' : 'come'} back when you sign in again.`
    : '';
  const edits = waiting
    ? `${waiting === 1 ? '1 change hasn’t' : `${waiting} changes haven’t`} synced yet. ${waiting === 1 ? 'It goes' : 'They go'} out when you sign in here again.`
    : '';
  const message = [local, edits].filter(Boolean).join(' ') || undefined;
  if (!(await ui.confirm({ title: 'Sign out?', message, confirmLabel: 'Sign out' }))) return;
  useDownloads.getState().clearAll();
  await useAuth.getState().signOut();
}
