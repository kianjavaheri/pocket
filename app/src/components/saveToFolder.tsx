// Desktop app: putting a song from the cloud in one of the watched folders (lib/folderSongs.web.ts).
import type { Track } from '@shared/types';
import { FolderDown, FolderOpen, FolderSearch } from 'lucide-react-native';

import { isDesktop, modKey } from '@/lib/desktop';
import { showInFinder, useWatcher } from '@/lib/exportWatcher';
import { chooseSaveFolder, fileOfSong, folderLabel, saveToFolder, targetOf, useFolderSongs, useSongMissing } from '@/lib/folderSongs';
import { isLocalId } from '@/lib/localLibrary';
import { type MenuDialog, type SheetAction, ui } from '@/stores/ui';
import { colors } from '@/theme';
import { SplitButton } from './primitives';

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
const fileBrowser = modKey === '⌘' ? 'Finder' : 'File Explorer';

const target = () => targetOf(useWatcher.getState().roots, useFolderSongs.getState());

/** Which folder, when there are several. */
function whichFolder(ids: string[], dirs: string[]): MenuDialog {
  const { roots } = useWatcher.getState();
  return {
    kind: 'actions',
    title: 'Save to',
    actions: [
      ...dirs.map((dir) => ({ label: folderLabel(dir, roots), icon: <FolderDown {...ic} />, onPress: () => void saveToFolder(ids, dir) })),
      { label: 'Another folder…', icon: <FolderOpen {...ic} />, separatorBefore: true, onPress: () => void chooseSaveFolder().then((dir) => (dir ? saveToFolder(ids, dir) : undefined)) },
    ],
  };
}

/** In a song's menu: put it in a folder, or show the file that's there. */
export function folderActions(tracks: Track[]): SheetAction[] {
  if (!isDesktop) return [];
  const { roots } = useWatcher.getState();
  const to = target();
  if (!to || !roots.some((r) => r.active)) return [];
  const missing = tracks.filter((t) => t.currentVersion && !isLocalId(t.id) && !fileOfSong(t));
  const ids = missing.map((t) => t.id);
  if (!ids.length) {
    const file = tracks.length === 1 ? fileOfSong(tracks[0]!) : undefined;
    return file ? [{ label: `Show in ${fileBrowser}`, icon: <FolderSearch {...ic} />, onPress: () => void showInFinder(file) }] : [];
  }
  const some = ids.length < tracks.length ? ` ${ids.length}` : '';
  const dirs = [...new Set([to, ...roots.filter((r) => r.active).map((r) => r.path)])];
  return dirs.length === 1
    ? [{ label: `Save${some} to ${folderLabel(to, roots)}`, icon: <FolderDown {...ic} />, onPress: () => void saveToFolder(ids, to) }]
    : [{ label: `Save${some} to a folder`, opens: true, icon: <FolderDown {...ic} />, submenu: () => whichFolder(ids, dirs), onPress: () => ui.menu(whichFolder(ids, dirs)) }];
}

const short = (name: string) => (name.length > 24 ? `${name.slice(0, 23).trimEnd()}…` : name);

/** On the page of a song that has no file in the folders: saves it, and beside that changes where to. */
export function SaveToFolder({ track, small }: { track: Track; small: boolean }) {
  const missing = useSongMissing(track);
  const saving = useFolderSongs((s) => s.saving.includes(track.id));
  const roots = useWatcher((s) => s.roots);
  const chosen = useFolderSongs((s) => s.chosen);
  const auto = useFolderSongs((s) => s.to);
  const to = targetOf(roots, { chosen, to: auto });
  if ((!missing && !saving) || !to) return null;
  const name = folderLabel(to, roots);
  return (
    <SplitButton
      title={small ? 'Save' : `Save to ${short(name)}`}
      hint={`Its file isn’t on this computer. Put it in ${to}`}
      icon={<FolderDown size={14} color={colors.text} strokeWidth={1.8} />}
      loading={saving}
      onPress={() => void saveToFolder([track.id], to)}
      side={{ label: 'Change the folder', hint: `Change the folder. Opens ${fileBrowser}`, icon: <FolderOpen size={14} color={colors.text} strokeWidth={1.8} />, onPress: () => void chooseSaveFolder() }}
    />
  );
}
