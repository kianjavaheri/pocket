// Songs that are in Pocket but have no file in the watched folders: pick some and put them there.
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { rootNames } from '@/lib/exportFiles';
import { useWatcher } from '@/lib/exportWatcher';
import { missingSongs, saveToFolder } from '@/lib/folderSongs';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { Cover } from '../Cover';
import { Button } from '../primitives';
import { fmtBytes } from '../settingsActions';
import { installFilesCss } from './css';

export const openMissing = () => {
  installFilesCss();
  ui.custom({ title: 'Songs that aren’t in your folders', centered: true, width: 460, render: () => <Missing /> });
};

function Missing() {
  const tracks = useLibrary((s) => s.tracks);
  const known = useWatcher((s) => s.known);
  const files = useWatcher((s) => s.files);
  const all = useWatcher((s) => s.roots);
  const roots = useMemo(() => all.filter((r) => r.active), [all]);
  const songs = useMemo(() => missingSongs(tracks, { known, files }), [tracks, known, files]);
  const [out, setOut] = useState<Set<string>>(new Set());
  const [to, setTo] = useState<string | null>(null);
  const names = rootNames(all);
  const dir = roots.find((r) => r.path === to)?.path ?? roots[0]?.path;
  const picked = songs.filter((t) => !out.has(t.id));
  const size = picked.reduce((n, t) => n + (t.currentVersion?.sizeBytes ?? 0), 0);

  if (!songs.length) return <p style={{ margin: 0 }}>All your songs are on this computer.</p>;
  return (
    <div className="fs-form">
      <label className="fs-pick fs-every">
        <input type="checkbox" checked={!out.size} ref={(el) => void (el && (el.indeterminate = !!out.size && picked.length > 0))} onChange={() => setOut(new Set(picked.length ? songs.map((t) => t.id) : []))} />
        <span>
          {picked.length} of {songs.length} · {fmtBytes(size)}
        </span>
      </label>
      <div className="fs-songs">
        {songs.map((t) => (
          <label key={t.id} className="fs-pick">
            <input
              type="checkbox"
              checked={!out.has(t.id)}
              onChange={() => {
                const next = new Set(out);
                if (!next.delete(t.id)) next.add(t.id);
                setOut(next);
              }}
            />
            <Cover title={t.title} url={t.coverUrl} size={30} radius={6} />
            <span title={t.currentVersion?.filename}>
              {t.title}
              <em>{t.currentVersion?.filename}</em>
            </span>
          </label>
        ))}
      </div>
      {roots.length > 1 ? (
        <div role="radiogroup" aria-label="Save to" className="fs-to">
          {roots.map((r) => (
            <button key={r.path} role="radio" aria-checked={r.path === dir} title={r.path} className="fs-pill" data-on={r.path === dir} onClick={() => setTo(r.path)}>
              {names.get(r.path)}
            </button>
          ))}
        </div>
      ) : null}
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
        <Button title="Cancel" variant="secondary" onPress={() => ui.dismiss()} />
        <Button
          title={dir ? `Save to ${names.get(dir)}` : 'No folder to save to'}
          disabled={!picked.length || !dir}
          onPress={() => {
            ui.dismiss();
            void saveToFolder(picked.map((t) => t.id), dir!);
          }}
        />
      </View>
    </div>
  );
}
