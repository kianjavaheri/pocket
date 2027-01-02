// One backup: copies what isn't in the folder yet, and never removes or replaces a song there. What's deleted in
// Pocket, by accident or not, is still in the backup. backup.web.ts says where and when.
import type { Collection, Note, Tag, Track, TrackVersion } from '@shared/types';
import { extOf, namer, safeName } from '@shared/zip';

/** The backup's folder. Paths are inside it, with "/". */
export interface Disk {
  /** Every file there, with its size. */
  list(): Promise<Map<string, number>>;
  readText(path: string): Promise<string | null>;
  /** Makes the folders on the way. Whole or not at all: a half-written file never gets this name. */
  write(path: string, bytes: Uint8Array): Promise<void>;
}

export interface BackupSong {
  song: Track;
  versions: TrackVersion[];
  stems: { stem: Track; files: TrackVersion[] }[];
  notes: Note[];
}
export interface BackupSource {
  songs: Track[];
  tags: Tag[];
  collections: Collection[];
  /** Null: it was deleted meanwhile. */
  load(song: Track): Promise<BackupSong | null>;
  bytes(track: Track, v: TrackVersion): Promise<Uint8Array>;
}
export interface BackupResult {
  /** Files added just now. */
  added: number;
  /** Songs that couldn't be copied completely. */
  failed: string[];
}

export const INDEX = 'Pocket backup.json';
/** Which file is which version, so a song that's renamed later isn't copied again. */
interface Index {
  pocketBackup: 1;
  files: Record<string, string>;
}

const README = `This is a backup made by Pocket.

Songs: every version of every song, with its stems in a folder next to them.
Library: your notes, tags, collections and song details, one file for each day.

The songs are ordinary audio files. To get one back, add it to Pocket again.
You can move or copy this whole folder. Keep "${INDEX}" in it, or Pocket copies everything again.
`;

const text = (s: string) => new TextEncoder().encode(s);

export async function runBackup(disk: Disk, from: BackupSource, o: { today: string; onProgress: (done: number, total: number) => void; stopped: () => boolean }): Promise<BackupResult> {
  const there = await disk.list();
  let index: Index = { pocketBackup: 1, files: {} };
  try {
    const kept = JSON.parse((await disk.readText(INDEX)) ?? 'null') as Index | null;
    if (kept?.files && typeof kept.files === 'object') index = kept;
  } catch {
    // Not readable: files are found again by name and size below.
  }
  const next = namer(there.keys());
  const claimed = new Set(Object.values(index.files));
  if (!there.has('Read me.txt')) await disk.write('Read me.txt', text(README));

  const result: BackupResult = { added: 0, failed: [] };
  const details: object[] = [];
  const tagName = new Map(from.tags.map((t) => [t.id, t.name]));
  /** A folder for each song: the one it already has, whatever it's called now. */
  const folderOf = (ids: string[]) => {
    const known = ids.map((id) => index.files[id]).find(Boolean);
    return known ? known.split('/').slice(0, 2).join('/') : null;
  };
  const folders = namer(new Set([...there.keys()].map((p) => p.split('/').slice(0, 2).join('/'))));

  for (const [i, song] of from.songs.entries()) {
    if (o.stopped()) return result;
    o.onProgress(i, from.songs.length);
    try {
      const all = await from.load(song);
      if (!all) continue;
      const files = [...all.versions.map((v) => ({ t: song, v, stem: false })), ...all.stems.flatMap((s) => s.files.map((v) => ({ t: s.stem, v, stem: true })))];
      let dir = folderOf(files.map((f) => f.v.id));
      let added = false;
      for (const { t, v, stem } of files) {
        if (o.stopped()) return result;
        const known = index.files[v.id];
        if (known && there.get(known) === v.sizeBytes) continue;
        if (!dir) dir = lost(song.title, all.versions) ?? folders(`Songs/${safeName(song.title)}`);
        const name = safeName(v.filename.slice(0, v.filename.length - extOf(v.filename).length));
        const base = `${dir}/${stem ? 'Stems/' : ''}${name}`;
        // There already, and only the list of what's what was lost.
        const same = `${base}${extOf(v.filename)}`;
        if (there.get(same) === v.sizeBytes && !claimed.has(same)) {
          index.files[v.id] = same;
          claimed.add(same);
          added = true;
          continue;
        }
        const bytes = await from.bytes(t, v);
        if (bytes.length !== v.sizeBytes) throw new Error(`“${v.filename}” didn’t download completely.`);
        const path = next(base, extOf(v.filename));
        await disk.write(path, bytes);
        there.set(path, bytes.length);
        index.files[v.id] = path;
        claimed.add(path);
        result.added++;
        added = true;
      }
      if (added) await disk.write(INDEX, text(JSON.stringify(index)));
      details.push(describe(all, index, tagName));
    } catch (e) {
      // The disk is gone or full: the rest won't work either.
      if ((e as { disk?: boolean }).disk) throw e;
      console.warn('backup', song.title, e);
      result.failed.push(song.title);
    }
  }
  // Only a complete list: a song missing from it would look deleted.
  if (!result.failed.length) {
    const library = { madeOn: o.today, tags: from.tags.map((t) => ({ name: t.name, color: t.color })), collections: from.collections.map((c) => ({ name: c.name, description: c.description, songs: c.trackIds })), songs: details };
    await disk.write(`Library/${o.today}.json`, text(JSON.stringify(library, null, 1)));
  }
  o.onProgress(from.songs.length, from.songs.length);
  return result;

  /** The song's folder from before, when nothing says so any more: same name, and one of its files is in it. */
  function lost(title: string, versions: TrackVersion[]) {
    const dir = `Songs/${safeName(title)}`;
    return versions.some((v) => there.get(`${dir}/${safeName(v.filename.slice(0, v.filename.length - extOf(v.filename).length))}${extOf(v.filename)}`) === v.sizeBytes) ? dir : null;
  }
}

function describe({ song, versions, stems, notes }: BackupSong, index: Index, tagName: Map<string, string>) {
  const version = (v: TrackVersion) => ({ version: v.versionNumber, label: v.label ?? undefined, name: v.name ?? undefined, flares: v.flares?.length ? v.flares : undefined, file: index.files[v.id], bpm: v.bpm, key: v.key, lufs: v.lufs, addedOn: new Date(v.createdAt).toISOString() });
  const { id, title, status, artist, album, genre, year, producer, vocalist, samples, favoriteAt, notesText, notesBullets } = song;
  const numbers = new Map(versions.map((v) => [v.id, v.versionNumber]));
  return {
    id,
    title,
    status,
    tags: song.tagIds.map((x) => tagName.get(x)).filter(Boolean),
    ...{ artist, album, genre, year, producer, vocalist, samples, notesText, notesBullets },
    favorite: !!favoriteAt,
    versions: versions.map(version),
    stems: stems.map((s) => ({ title: s.stem.title, files: s.files.map(version) })),
    notes: notes.map((n) => ({ atSeconds: n.general ? null : n.atMs / 1000, text: n.body, kind: n.kind, done: !!n.doneAt, version: n.versionId ? numbers.get(n.versionId) : undefined, by: n.authorName ?? undefined })),
  };
}
