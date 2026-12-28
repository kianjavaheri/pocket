// Windows of the Files page: a question with a few answers, and turning a folder into a collection.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ApiError } from '@/lib/apiError';
import { dirOf, nameOf } from '@/lib/exportFiles';
import { folderToCollection, songsIn, useWatcher } from '@/lib/exportWatcher';
import { findTrack, useLibrary } from '@/stores/library';
import { ui, useUi } from '@/stores/ui';
import { colors } from '@/theme';
import { Button, Field, Text } from '../primitives';
import { installFilesCss } from './css';

/** Resolves with the answer's id, or null when it was closed. */
export function choose({ title, message, options }: { title: string; message: string; options: { id: string; label: string; destructive?: boolean }[] }): Promise<string | null> {
  return new Promise((resolve) => {
    const answer = (id: string | null) => {
      stop();
      if (id) ui.dismiss();
      resolve(id);
    };
    ui.custom({
      title,
      centered: true,
      render: () => (
        <View style={{ gap: 14 }}>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textDim }}>{message}</Text>
          <View style={{ gap: 8 }}>
            {options.map((o) => (
              <Button key={o.id} title={o.label} variant={o.destructive ? 'danger' : 'primary'} onPress={() => answer(o.id)} />
            ))}
            <Button title="Cancel" variant="secondary" onPress={() => ui.dismiss()} />
          </View>
        </View>
      ),
    });
    const mine = useUi.getState().dialog;
    const stop = useUi.subscribe((s) => {
      if (s.dialog !== mine) answer(null);
    });
  });
}

export const openFolderToCollection = (folder: string) => {
  installFilesCss();
  ui.custom({ title: 'Turn into a collection', centered: true, width: 440, render: () => <FolderToCollection folder={folder} /> });
};

const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

function FolderToCollection({ folder }: { folder: string }) {
  const [name, setName] = useState(nameOf(folder).slice(0, 80));
  const [direct] = useState(() => songsIn(folder, false));
  const [every] = useState(() => songsIn(folder, true));
  const inside = every.length - direct.length;
  const folders = new Set(every.map((f) => dirOf(f.path)).filter((d) => d !== folder)).size;
  const [deep, setDeep] = useState(!direct.length);
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const picked = deep ? every : direct;
  const known = useWatcher((s) => s.known);
  const missing = picked.filter((f) => !findTrack(useLibrary.getState(), known.get(f.path)?.track ?? '')).length;

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const c = await folderToCollection(folder, name.trim(), deep, keep);
      ui.dismiss();
      router.push(`/collections/${c.id}`);
    } catch (e) {
      ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');
      setBusy(false);
    }
  };

  return (
    <div className="fs-form">
      <Field autoFocus value={name} onChangeText={setName} placeholder="Name of the collection" maxLength={80} selectTextOnFocus onSubmitEditing={() => void create()} style={{ height: 38, fontSize: 14, borderRadius: 8, paddingHorizontal: 12 }} />
      {inside ? (
        <div role="radiogroup" aria-label="Which songs">
          <label className="fs-pick">
            <input type="radio" name="which" checked={!deep} disabled={!direct.length} onChange={() => setDeep(false)} />
            <span>
              Only the songs directly in it<em>{direct.length ? songs(direct.length) : 'There are none'}</em>
            </span>
          </label>
          <label className="fs-pick">
            <input type="radio" name="which" checked={deep} onChange={() => setDeep(true)} />
            <span>
              Also the songs in the folders inside it
              <em>
                {songs(every.length)}, {inside} of them in {folders === 1 ? '1 folder' : `${folders} folders`}
              </em>
            </span>
          </label>
        </div>
      ) : null}
      <label className="fs-pick">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        <span>
          Keep adding new songs from this folder<em>What you export or move into it later joins the collection.</em>
        </span>
      </label>
      {picked.length > 500 ? <p>A collection holds 500 songs, so the rest is left out.</p> : missing ? <p>{missing === picked.length ? (missing === 1 ? 'This song isn’t' : 'These aren’t') : `${missing} of them ${missing === 1 ? 'isn’t' : 'aren’t'}`} in Pocket yet. Pocket uploads {missing === 1 ? 'it' : 'them'} first, then adds {missing === 1 ? 'it' : 'them'}.</p> : null}
      <div className="fs-buttons">
        <Button title="Cancel" variant="secondary" onPress={() => ui.dismiss()} />
        <Button title={picked.length ? `Create with ${songs(Math.min(500, picked.length))}` : 'Create empty'} onPress={() => void create()} disabled={!name.trim()} loading={busy} />
      </div>
    </div>
  );
}
