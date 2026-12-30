// What Pocket can't know about the export folder, asked in a corner: is this song another version of that
// one, and should the songs of deleted files stay. "Later" waits until the next time Pocket opens.
import { X } from 'lucide-react-native';
import { useState } from 'react';

import { dirOf, nameOf, type Question, rootNames } from '@/lib/exportFiles';
import { answered, rootOf, uploadFiles, useWatcher } from '@/lib/exportWatcher';
import { leaveOut, saveToFolder, useFolderSongs } from '@/lib/folderSongs';
import { findTrack, useLibrary } from '@/stores/library';
import { ui, useUi } from '@/stores/ui';
import { isAudioFile } from '@/stores/uploads';
import { deleteSongs } from '../bulk';
import { Cover } from '../Cover';
import { mergeAsVersion, openTrack } from '../stems';
import { installFilesCss } from './css';

installFilesCss();

const idOf = (q: Question) => JSON.stringify(q);

export function FileQuestions() {
  const questions = useWatcher((s) => s.questions);
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const synced = useLibrary((s) => !!s.lastSync);
  const editing = useUi((s) => s.path === '/editor');
  const [later, setLater] = useState<string[]>([]);
  const asking = useFolderSongs((s) => s.asking);
  if (!synced || editing) return null;

  // Without songs that were deleted, or became a version of another, in the meantime.
  const lib = { tracks, stems };
  const open = questions.flatMap((q): { q: Question; now: Question }[] => {
    if (later.includes(idOf(q))) return [];
    if (q.kind === 'subfolders') return [{ q, now: q }];
    if (q.kind === 'deleted') {
      const files = q.files.filter((f) => findTrack(lib, f.track));
      return files.length ? [{ q, now: { ...q, files } }] : [];
    }
    const like = q.like.filter((id) => findTrack(lib, id));
    return like.length && findTrack(lib, q.track) ? [{ q, now: { ...q, like } }] : [];
  });
  const top = open[0];
  const arrived = asking.filter((id) => !later.includes(id) && tracks.some((t) => t.id === id));
  if (!top && arrived.length)
    return (
      <div className="fs-card" role="dialog" aria-label="Where to save new songs" key="arrived">
        <Arrived ids={arrived} />
        <button className="fs-later" title="Ask me later" aria-label="Ask me later" onClick={() => setLater((l) => [...l, ...arrived])}>
          <X size={14} color="currentColor" />
        </button>
      </div>
    );
  if (!top) return null;
  return (
    <div className="fs-card" role="dialog" aria-label="A question about your export folders" key={idOf(top.q)}>
      <Ask q={top.q} now={top.now} rest={open.length - 1} others={open.slice(1).map((o) => o.q)} />
      <button className="fs-later" title="Ask me later" aria-label="Ask me later" onClick={() => setLater((l) => [...l, ...open.map((o) => idOf(o.q))])}>
        <X size={14} color="currentColor" />
      </button>
    </div>
  );
}

/** Songs from the phone or another computer, with several folders they could go in. */
function Arrived({ ids }: { ids: string[] }) {
  const roots = useWatcher((s) => s.roots);
  const first = useLibrary((s) => findTrack(s, ids[0]!));
  const names = rootNames(roots);
  const one = ids.length === 1;
  return (
    <>
      <h3>{one ? `“${first?.title}” isn’t on this computer yet` : `${ids.length} new songs aren’t on this computer yet`}</h3>
      <p>Which folder should {one ? 'it' : 'they'} go in?</p>
      <div className="fs-answers">
        {roots.filter((r) => r.active).map((r) => (
          <button key={r.path} title={r.path} onClick={() => void saveToFolder(ids, r.path)}>
            {names.get(r.path)}
          </button>
        ))}
        <button onClick={() => leaveOut(ids)}>Don’t save {one ? 'it' : 'them'}</button>
      </div>
    </>
  );
}

function Ask({ q, now, rest, others }: { q: Question; now: Question; rest: number; others: Question[] }) {
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    await job();
    setBusy(false);
  };

  if (now.kind === 'subfolders') {
    const { songs, folders } = now;
    return (
      <>
        <h3>
          {songs === 1 ? 'There’s 1 song' : `There are ${songs} songs`} in the folders inside your export folder
        </h3>
        <p>
          Pocket looks in there now too. {songs === 1 ? 'It isn’t' : 'They aren’t'} in Pocket yet{folders > 1 ? ` (from ${folders} folders)` : ''}. New exports upload either way.
        </p>
        <div className="fs-answers">
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { files, known } = useWatcher.getState();
                await uploadFiles(files.filter((f) => isAudioFile(nameOf(f.path)) && dirOf(f.path) !== rootOf(f.path) && known.get(f.path)?.skip).map((f) => f.path));
                answered(q);
              })
            }>
            {songs === 1 ? 'Upload it' : 'Upload them'}
          </button>
          <button disabled={busy} onClick={() => answered(q)}>
            Only new exports
          </button>
        </div>
      </>
    );
  }

  if (now.kind === 'deleted') {
    const { files } = now;
    const one = files.length === 1;
    const ids = [...new Set(files.map((f) => f.track))];
    const songs = ids.length === 1 ? 'song' : 'songs';
    return (
      <>
        <h3>{one ? 'This file was deleted from your export folder' : `${files.length} files were deleted from your export folder`}</h3>
        <ul>
          {files.slice(0, 5).map((f) => (
            <li key={f.path} title={f.path}>
              {nameOf(f.path)} <em>in {nameOf(dirOf(f.path))}</em>
            </li>
          ))}
          {files.length > 5 ? <li>and {files.length - 5} more</li> : null}
        </ul>
        <p style={{ marginTop: 8 }}>Do you want to keep the {songs} in Pocket?</p>
        <div className="fs-answers">
          <button disabled={busy} onClick={() => answered(q)}>
            Keep the {songs}
          </button>
          <button
            data-danger
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await deleteSongs(ids);
                answered(q);
              })
            }>
            Delete the {songs} from Pocket too
          </button>
        </div>
      </>
    );
  }

  const same = others.filter((o) => o.kind === 'version');
  return (
    <>
      <h3>
        Is “{nameOf(now.path)}” in {nameOf(dirOf(now.path))} a new version?
      </h3>
      <p>You already have a song with that name from somewhere else. For now it’s a song of its own.</p>
      <div className="fs-answers">
        {now.like.slice(0, 4).map((id) => (
          <Like
            key={id}
            id={id}
            busy={busy}
            onPick={() =>
              void run(async () => {
                const lib = useLibrary.getState();
                const track = findTrack(lib, now.track);
                const song = findTrack(lib, id);
                // (That it's answered is noted there, once the server has done it.)
                if (track && song) await mergeAsVersion(track, song);
              })
            }
          />
        ))}
        <button disabled={busy} onClick={() => answered(q)}>
          No, it’s a song of its own
        </button>
        {same.length ? (
          <button
            disabled={busy}
            onClick={() => {
              [q, ...same].forEach(answered);
              ui.toast('They stay songs of their own');
            }}>
            Songs of their own, all {same.length + 1}
          </button>
        ) : null}
      </div>
      <p style={{ marginTop: 10, fontSize: 12 }}>
        <a role="link" tabIndex={0} style={{ textDecoration: 'underline' }} onClick={() => openTrack(now.track)}>
          Open the new one
        </a>
        {rest ? ` · ${rest} more ${rest === 1 ? 'question' : 'questions'}` : ''}
      </p>
    </>
  );
}

/** "Yes, of this song": with where its file is, since the names are the same. */
function Like({ id, busy, onPick }: { id: string; busy: boolean; onPick: () => void }) {
  const song = useLibrary((s) => findTrack(s, id));
  const from = useWatcher((s) => [...s.known].find(([, k]) => k.track === id && !k.gone && !k.copy)?.[0]);
  if (!song) return null;
  return (
    <button disabled={busy} onClick={onPick}>
      <Cover title={song.title} url={song.coverUrl} size={24} radius={5} />
      <span>
        Yes, of “{song.title}”<em>{from ? `In ${nameOf(dirOf(from))}` : 'Not from your folders'}</em>
      </span>
    </button>
  );
}
