// What both versions of the editor do: the computer's (Editor.tsx) and the touch one (touch/).
import type { Track } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import { Copy, FolderOpen, Pencil, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect } from 'react';
import { Platform } from 'react-native';

import { SongPicker } from '@/components/tools/SongPicker';
import { isTouchBrowser } from '@/lib/device';
import { useDroppedFiles } from '@/stores/droppedFiles';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { forget } from './projectSync';
import { copyProject, deleteProject, leave, openProject, type Project, renameProject } from './projects';
import { sourceOf } from './sources';
import { addFiles, addSong, useEditor } from './store';
import { pause } from './transport';

export const pickSong = () =>
  ui.custom({
    title: 'Add from your library',
    centered: true,
    width: 420,
    render: () => (
      <SongPicker
        onPick={(t, v) => {
          ui.dismiss();
          void addSong(t, v);
        }}
      />
    ),
  });

/** "Open in editor" on a song: a project of its own, unless the one that's open has the song in it. */
async function openSong(t: Track) {
  if (useEditor.getState().edit.sources.some((id) => sourceOf(id).song?.id === t.id)) return;
  if (t.currentVersion && (await leave())) void addSong(t, t.currentVersion);
}

/** Files dropped on the window, and songs opened from their menu. */
export function useArrivals() {
  const dropped = useDroppedFiles((s) => s.files);
  const wanted = useDroppedFiles((s) => s.song);
  useEffect(() => {
    if (!dropped.length) return;
    useDroppedFiles.setState({ files: [] });
    addFiles(dropped);
  }, [dropped]);
  useEffect(() => {
    if (!wanted) return;
    useDroppedFiles.setState({ song: null });
    void openSong(wanted);
  }, [wanted]);
}

function quiet() {
  const p = usePlayer.getState();
  if ((p.playing || p.buffering) && !p.elsewhere) p.toggle();
}

/**
 * Music stops where its bar isn't shown, so nothing plays that you couldn't stop: in the app always, in a browser
 * while a project is open, and on a computer not before something is done in it (`startWorking`).
 */
export function useQuietPlayer() {
  const open = useEditor((s) => s.edit.sources.length > 0);
  const working = useEditor((s) => s.working);
  const off = Platform.OS !== 'web' || (open && (isTouchBrowser || working));
  useFocusEffect(
    useCallback(() => {
      if (off) quiet();
    }, [off]),
  );
  useFocusEffect(
    useCallback(
      () => () => {
        pause();
        useEditor.setState({ working: false });
      },
      [],
    ),
  );
  useEffect(() => {
    if (!open) useEditor.setState({ working: false });
  }, [open]);
}

/** Something was done in the project that's open. */
export const startWorking = () => {
  const { edit, working } = useEditor.getState();
  if (!working && edit.sources.length) useEditor.setState({ working: true });
};

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

export function projectMenu(p: Project) {
  ui.actions({
    title: p.name,
    actions: [
      { label: 'Open', icon: <FolderOpen {...ic} />, onPress: () => void openProject(p) },
      { label: 'Rename', icon: <Pencil {...ic} />, onPress: () => void ui.prompt({ title: 'Rename project', initial: p.name, confirmLabel: 'Rename' }).then((name) => (name ? renameProject(p, name) : undefined)) },
      { label: 'Duplicate', icon: <Copy {...ic} />, onPress: () => void copyProject(p) },
      {
        label: 'Delete',
        icon: <Trash2 {...ic} color={colors.danger} />,
        destructive: true,
        separatorBefore: true,
        onPress: () =>
          void ui
            .confirm({ title: `Delete “${p.name}”?`, message: 'The project is deleted for good, on all your devices. Songs and files you made with it stay.', confirmLabel: 'Delete', destructive: true })
            .then((yes) => (yes ? forget(p).then(() => deleteProject(p)) : undefined)),
      },
    ],
  });
}
