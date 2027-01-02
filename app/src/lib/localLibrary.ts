// Songs kept only on this device. Answers the same calls the server does for its songs (api.ts sends
// anything with a "local-" id here), so every screen works the same for both.
import { carryBars, measuredBpm, roundBpm, sameLength } from '@shared/bars';
import { StemMatcher } from '@shared/stems';
import { autoStatus, generalNotes, type Note, type NoteKind, tempoKeyFromFilename, titleFromFilename, titleKey, type SplitVersionResponse, type Track, type TrackVersion, TRASH_DAYS, type TrashItem } from '@shared/types';

import type { TrackPatch, VersionPatch } from './api';
import { ApiError } from './apiError';
import { deleteRecord, loadRecords, putAudio, putImage, readAudio, readImage, releaseUrl, removeFile, saveRecord, urlOf } from './localFiles';
import type { LocalRecord, LocalVersion } from './localFiles.types';
import type { Measured, UploadSource } from './source';

const PREFIX = 'local-';
const DONE_KEEP_MS = 14 * 24 * 3600_000;

/** Ids of songs, versions and notes that only exist on this device. */
export const isLocalId = (id: string | null | undefined): boolean => !!id && id.startsWith(PREFIX);

/** `filed`: songs that turned out to be (maybe) stems of the one just added. */
type Added = { track: Track; versionNumber: number; duplicateOfVersion?: number; filed?: Track[] };

let owner: string | null = null;
const recs = new Map<string, LocalRecord>();
/** Songs in Recently deleted. Kept apart, so nothing else sees them. */
const bin = new Map<string, LocalRecord>();
/** File name → playable URL. */
const urls = new Map<string, string>();

const newId = () => PREFIX + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const extOf = (filename: string) => (filename.split('.').pop() ?? 'wav').toLowerCase();

async function attach(name: string) {
  if (!urls.has(name)) urls.set(name, await urlOf(name));
}
async function discard(name: string) {
  const url = urls.get(name);
  urls.delete(name);
  if (url) releaseUrl(url);
  await removeFile(name).catch(() => {});
}

function need(id: string): LocalRecord {
  const rec = recs.get(id);
  if (!rec) throw new ApiError(404, 'not_found', 'Track not found.');
  return rec;
}

/** Saves the new state first, so a full disk leaves both the screen and storage as they were. */
async function commit(rec: LocalRecord) {
  const mine = owner;
  await saveRecord(rec);
  if (mine === owner) recs.set(rec.id, rec);
}

/** Removes a song from this device for good. */
async function erase(rec: LocalRecord) {
  await deleteRecord(rec.id);
  recs.delete(rec.id);
  bin.delete(rec.id);
  for (const f of filesOf(rec)) await discard(f);
}
const filesOf = (r: LocalRecord) => [...r.versions.map((v) => v.file), ...(r.trashed ?? []).map((t) => t.version.file), ...(r.cover ? [r.cover] : [])];
/** Everything deleted along with a song: itself first, then its stems. */
const deletedWith = (rec: LocalRecord) => [rec, ...[...bin.values()].filter((r) => r.track.parentId === rec.id && r.deletedAt === rec.deletedAt)];

const toVersion = ({ file, ...v }: LocalVersion): TrackVersion => ({ ...v, bpm: v.bpmManual || v.bars?.bpm ? v.bpm : measuredBpm(v.bpm), url: urls.get(file) ?? '' });
const byNewest = (a: { versionNumber: number }, b: { versionNumber: number }) => b.versionNumber - a.versionNumber;

function toTrack(rec: LocalRecord): Track {
  const newest = [...rec.versions].sort(byNewest)[0];
  const current = rec.versions.find((v) => v.id === rec.currentVersionId) ?? newest;
  return {
    ...rec.track,
    id: rec.id,
    status: rec.track.statusAuto ? autoStatus(rec.versions.length, current?.durationMs) : rec.track.status,
    currentVersion: current ? toVersion(current) : null,
    latestFile: newest?.filename,
    files: rec.versions.length > 1 ? [...new Set(rec.versions.flatMap((v) => (v.name ? [v.filename, v.name] : [v.filename])))] : undefined,
    versionCount: rec.versions.length,
    coverUrl: rec.cover ? (urls.get(rec.cover) ?? null) : null,
  };
}

const namesOf = (r: LocalRecord) => [r.track.title, ...r.versions.map((v) => titleFromFilename(v.filename))].map(titleKey);

/** The song on this device that a name is a stem of ("chowa drums" → chowa), like the server does for cloud songs. */
/** Added to this song as a stem: named by what follows the song's name, if that's in there. */
function stemIn(songId: string, title: string) {
  const m = new StemMatcher(namesOf(need(songId)).map((key) => ({ id: songId, key }))).match(title);
  return { songId, stemTitle: m?.stemTitle || title, stemKey: m?.stemKey || titleKey(title), sure: true };
}
function stemOf(title: string) {
  const songs = [...recs.values()].filter((r) => !r.track.parentId);
  // Titles before file names: a song actually called that wins.
  const names = [...songs.map((r) => ({ id: r.id, key: titleKey(r.track.title) })), ...songs.flatMap((r) => namesOf(r).map((key) => ({ id: r.id, key })))];
  return new StemMatcher(names).match(title);
}

/** One file at a time, so a song and its stems dropped together find each other. */
let adding: Promise<unknown> = Promise.resolve();

async function sameBytes(a: UploadSource, b: UploadSource): Promise<boolean> {
  const STEP = 4 * 1024 * 1024;
  const bytes = async (s: UploadSource, from: number) => {
    const c = await s.readChunk(from, Math.min(s.size, from + STEP));
    return c instanceof Uint8Array ? c : new Uint8Array(await c.arrayBuffer());
  };
  if (a.size !== b.size) return false;
  for (let at = 0; at < a.size; at += STEP) {
    const [x, y] = await Promise.all([bytes(a, at), bytes(b, at)]);
    if (x.length !== y.length || x.some((v, i) => v !== y[i])) return false;
  }
  return true;
}

/** What's known about a file that may be a stem: its song, and the version of that it was made for. */
type StemInfo = { stemOf?: string; madeFor?: string };

const cloudOnly = (what: string) => new ApiError(400, 'local_only', `${what} Upload it to the cloud first.`);

export const local = {
  async load(userId: string) {
    if (owner === userId) return;
    local.reset();
    const loaded = await loadRecords(userId);
    const files = loaded.flatMap((r) => (r.deletedAt ? [] : r.versions.map((v) => v.file)).concat(r.cover ?? []));
    await Promise.all(files.map((f) => attach(f).catch(() => {})));
    owner = userId;
    for (const r of loaded) (r.deletedAt ? bin : recs).set(r.id, r);
    void local.purge('expired').catch(() => {});
  },

  reset() {
    owner = null;
    recs.clear();
    bin.clear();
    urls.forEach(releaseUrl);
    urls.clear();
  },

  /** `tagIds`: the tags that still exist (others are dropped from what's shown). */
  tracks(tagIds?: Set<string>): Track[] {
    return [...recs.values()].map(toTrack).map((t) => (tagIds ? { ...t, tagIds: t.tagIds.filter((x) => tagIds.has(x)) } : t));
  },

  /** The songs as they're stored right now, whatever another tab did. Null when it isn't known. */
  async stored(): Promise<Track[] | null> {
    const mine = owner;
    if (!mine) return null;
    const all = await loadRecords(mine);
    return mine === owner ? all.filter((r) => !r.deletedAt).map(toTrack) : null;
  },

  /**
   * Puts a whole song from the cloud here: every version (files already on this device), its notes and cover.
   * `parentId`: the song here it's a stem of; `madeFor`: that song's versions, old id to new.
   */
  async take(song: { track: Track; versions: { version: TrackVersion; source: UploadSource }[]; notes: Note[]; cover: { body: Blob | Uint8Array; type: string } | null }, parentId: string | null = null, madeFor?: Map<string, string>) {
    if (!owner) throw new ApiError(401, 'signed_out', 'Sign in first.');
    const id = newId();
    const ids = new Map(song.versions.map(({ version }) => [version.id, newId()]));
    const files: string[] = [];
    try {
      const versions: LocalVersion[] = [];
      for (const { version, source } of song.versions) {
        const file = `${ids.get(version.id)}.${extOf(version.filename)}`;
        files.push(file);
        await putAudio(file, source);
        await attach(file);
        const { url: _, madeFor: was, ...rest } = version;
        const now = was && madeFor?.get(was);
        versions.push({ ...rest, id: ids.get(version.id)!, trackId: id, file, ...(now ? { madeFor: now } : {}) });
      }
      let cover: string | null = null;
      if (song.cover) {
        cover = `${newId()}.${song.cover.type === 'image/png' ? 'png' : song.cover.type === 'image/webp' ? 'webp' : song.cover.type === 'image/heic' ? 'heic' : 'jpg'}`;
        files.push(cover);
        await putImage(cover, song.cover.body);
        await attach(cover);
      }
      const { id: __, currentVersion, versionCount: ___, coverUrl: ____, ...track } = song.track;
      const rec: LocalRecord = {
        id,
        userId: owner,
        track: { ...track, parentId, suggestedParentId: null },
        currentVersionId: (currentVersion && ids.get(currentVersion.id)) || versions[versions.length - 1]!.id,
        versions,
        notes: song.notes.map((n) => ({ ...n, id: newId(), trackId: id, versionId: (n.versionId && ids.get(n.versionId)) || null, doneVersionId: (n.doneVersionId && ids.get(n.doneVersionId)) || null })),
        cover,
        ownSong: !parentId,
      };
      await commit(rec);
      return { track: toTrack(rec), ids, versions: versions.map(toVersion) };
    } catch (e) {
      for (const f of files) await discard(f).catch(() => {});
      throw e;
    }
  },
  /** Takes back what `take` made. */
  async untake(id: string) {
    const rec = recs.get(id);
    if (rec) await erase(rec);
  },

  /**
   * Adds a file: a new song, a stem of one here, or a new version of one with the same name (or of `trackId`).
   * `stem.of`: it's a stem of that song, whatever it's called.
   */
  add(source: UploadSource, a: Measured | null, trackId?: string, as?: StemInfo): Promise<Added> {
    const run = adding.then(() => local.addNow(source, a, trackId, as));
    adding = run.catch(() => {});
    return run;
  },

  async addNow(source: UploadSource, a: Measured | null, trackId?: string, as?: StemInfo): Promise<Added> {
    if (!owner) throw new ApiError(401, 'signed_out', 'Sign in first.');
    const title = source.newSong ?? titleFromFilename(source.name);
    const key = titleKey(title);
    let rec = trackId ? need(trackId) : source.newSong || as?.stemOf ? undefined : [...recs.values()].find((r) => !r.track.parentId && namesOf(r).includes(key));
    const stem = rec || source.newSong ? null : as?.stemOf ? stemIn(as.stemOf, title) : stemOf(title);
    if (stem?.sure) {
      rec = [...recs.values()].find(
        (r) => r.track.parentId === stem.songId && (titleKey(r.track.title) === stem.stemKey || r.versions.some((v) => titleKey(titleFromFilename(v.filename)) === key)),
      );
    }
    const prev = rec?.versions.find((v) => v.id === rec.currentVersionId);
    const lufs = a?.analysis?.lufs ?? null;
    if (rec && prev && a?.peaks && lufs != null && prev.sizeBytes === source.size && prev.lufs === lufs && JSON.stringify(prev.peaks) === JSON.stringify(a.peaks)) {
      // Size, waveform and loudness match, but a small change on a loud master looks the same to those: compare the files.
      if (await sameBytes(await readAudio(prev.file, prev.filename, prev.mime, prev.sizeBytes), source)) {
        return { track: toTrack(rec), versionNumber: prev.versionNumber, duplicateOfVersion: prev.versionNumber };
      }
    }

    const id = rec?.id ?? newId();
    const versionId = newId();
    const file = `${versionId}.${extOf(source.name)}`;
    const now = Date.now();
    // Tempo/key in the file name beat what was typed on the last version, which beats detection.
    const named = tempoKeyFromFilename(source.name);
    const bpm = named.bpm ?? (prev?.bpmManual && !a?.bars?.bpm ? prev.bpm : null);
    const musicalKey = named.keys.length === 1 ? named.keys[0]! : prev?.keyManual ? prev.key : null;
    const bars = carryBars(a?.bars ?? null, prev?.bars ?? null, sameLength(prev?.durationMs, a?.durationMs));
    const version: LocalVersion = {
      id: versionId,
      trackId: id,
      versionNumber: Math.max(0, ...(rec?.versions ?? []).map((v) => v.versionNumber)) + 1,
      filename: source.name,
      mime: source.mime,
      sizeBytes: source.size,
      durationMs: a?.durationMs ?? null,
      peaks: a?.peaks ?? null,
      bpm: bpm ?? bars?.bpm ?? a?.analysis?.bpm ?? null,
      key: musicalKey ?? a?.analysis?.key ?? null,
      lufs,
      peakDb: a?.analysis?.peakDb ?? null,
      sampleRate: a?.analysis?.sampleRate ?? null,
      channels: a?.analysis?.channels ?? null,
      analyzed: !!a?.analysis,
      bpmManual: bpm != null,
      keyManual: musicalKey != null,
      bars,
      ...(as?.madeFor ? { madeFor: as.madeFor } : {}),
      createdAt: now,
      file,
    };
    await putAudio(file, source);
    try {
      await attach(file);
      // The song may have changed while the file was copied; build on what's there now.
      const base = rec ? need(rec.id) : null;
      const next: LocalRecord = base
        ? {
            ...base,
            versions: [...base.versions, version],
            currentVersionId: versionId,
            track: { ...base.track, updatedAt: now, status: !base.track.statusAuto && base.track.status === 'done' ? 'refining' : base.track.status },
          }
        : {
            id,
            userId: owner,
            versions: [version],
            currentVersionId: versionId,
            notes: [],
            cover: null,
            ...(source.newSong ? { ownSong: true } : {}),
            track: {
              title: stem?.sure ? stem.stemTitle : title,
              status: 'idea',
              statusAuto: true,
              tagIds: [],
              notesText: '',
              notesBullets: '',
              notesStyle: 'text',
              artist: null,
              album: null,
              genre: null,
              year: null,
              producer: null,
              vocalist: null,
              samples: null,
              parentId: stem?.sure ? stem.songId : null,
              suggestedParentId: stem && !stem.sure ? stem.songId : null,
              createdAt: now,
              updatedAt: now,
            },
          };
      await commit(next);
      return { track: toTrack(next), versionNumber: version.versionNumber, filed: rec || stem?.sure || source.newSong ? [] : await local.adoptStems(id) };
    } catch (e) {
      await discard(file);
      throw e;
    }
  },

  /** Stems added before their song move under it once it arrives. */
  async adoptStems(songId: string): Promise<Track[]> {
    const filed: Track[] = [];
    const parents = new Set([...recs.values()].map((r) => r.track.parentId));
    const matcher = new StemMatcher(namesOf(need(songId)).map((key) => ({ id: songId, key })));
    for (const r of [...recs.values()]) {
      if (r.id === songId || r.track.parentId || r.ownSong || parents.has(r.id)) continue;
      const m = matcher.match(r.track.title);
      if (!m) continue;
      const next = { ...r, track: { ...r.track, ...(m.sure ? { parentId: songId, suggestedParentId: null, title: m.stemTitle } : { suggestedParentId: songId }) } };
      await commit(next);
      filed.push(toTrack(next));
    }
    return filed;
  },

  async update(id: string, p: TrackPatch): Promise<Track> {
    const rec = need(id);
    const track = { ...rec.track };
    if (p.title !== undefined) track.title = p.title.trim() || track.title;
    if (p.tagIds) track.tagIds = [...new Set(p.tagIds)];
    if (p.notesText !== undefined || p.notesBullets !== undefined || p.notesStyle) {
      const had = generalNotes(track);
      delete track.notes;
      Object.assign(track, { notesText: p.notesText ?? had.text, notesBullets: p.notesBullets ?? had.bullets, notesStyle: p.notesStyle ?? track.notesStyle });
    }
    if (p.status === 'auto') track.statusAuto = true;
    else if (p.status) Object.assign(track, { status: p.status, statusAuto: false });
    for (const k of ['artist', 'album', 'genre', 'producer', 'vocalist', 'samples'] as const) if (p[k] !== undefined) track[k] = p[k]?.trim() || null;
    if (p.year !== undefined) track.year = p.year;
    if (p.favoriteAt !== undefined) track.favoriteAt = p.favoriteAt;
    const next = { ...rec, track };
    await commit(next);
    return toTrack(next);
  },

  track: async (id: string) => toTrack(need(id)),
  versions: async (id: string) => [...need(id).versions].sort(byNewest).map(toVersion),
  /** Every file of every stem of a song. */
  stemFiles: async (songId: string) => [...recs.values()].filter((r) => r.track.parentId === songId).flatMap((r) => [...r.versions].sort(byNewest).map(toVersion)),

  /** Moves the song and any stems filed under it to Recently deleted. */
  async remove(id: string) {
    need(id);
    const deletedAt = Date.now();
    // Song last: if this stops halfway, the song is still there to delete again.
    for (const rec of [...recs.values()].filter((r) => r.id === id || r.track.parentId === id).sort((a, b) => Number(a.id === id) - Number(b.id === id))) {
      const next = { ...rec, deletedAt };
      await saveRecord(next);
      recs.delete(rec.id);
      bin.set(rec.id, next);
    }
  },
  /** The song lives in the cloud now: drops it here. Its versions in Recently deleted stay there. */
  async movedAway(id: string) {
    const rec = need(id);
    const left = (rec.trashed ?? []).map((t) => t.version).sort((a, b) => a.versionNumber - b.versionNumber);
    if (left.length) {
      const kept = newId();
      const rest = { ...rec, id: kept, versions: left.map((v) => ({ ...v, trackId: kept })), currentVersionId: left[left.length - 1]!.id, notes: [], cover: null, trashed: [], deletedAt: Date.now() };
      await saveRecord(rest);
      bin.set(kept, rest);
    }
    await erase({ ...rec, trashed: [] });
  },

  trash(): TrashItem[] {
    const size = (r: LocalRecord) => r.versions.reduce((n, v) => n + v.sizeBytes, 0);
    const songs = [...bin.values()].flatMap((r): TrashItem[] => {
      // Stems deleted with their song are part of its entry.
      if (r.track.parentId && bin.get(r.track.parentId)?.deletedAt === r.deletedAt) return [];
      const all = deletedWith(r);
      return [
        {
          id: r.id,
          kind: 'track',
          title: r.track.title,
          coverUrl: toTrack(r).coverUrl,
          versionNumber: null,
          filename: null,
          versionCount: r.versions.length,
          stemCount: all.length - 1,
          sizeBytes: all.reduce((n, x) => n + size(x), 0),
          deletedAt: r.deletedAt!,
        },
      ];
    });
    const versions = [...recs.values()].flatMap((r) =>
      (r.trashed ?? []).map(
        (t): TrashItem => ({
          id: t.version.id,
          kind: 'version',
          title: r.track.title,
          coverUrl: null,
          versionNumber: t.version.versionNumber,
          label: t.version.label,
          filename: t.version.filename,
          versionCount: 1,
          stemCount: 0,
          sizeBytes: t.version.sizeBytes,
          deletedAt: t.deletedAt,
        }),
      ),
    );
    return [...songs, ...versions];
  },

  /** Puts a deleted song (with its stems) or version back. Returns the song. */
  async restore(id: string): Promise<Track> {
    const song = bin.get(id);
    if (song) {
      const all = deletedWith(song);
      await Promise.all(all.flatMap(filesOf).map((f) => attach(f).catch(() => {})));
      for (const { deletedAt: _, ...rec } of all) {
        // A stem whose song is gone comes back as its own song, under its file's name.
        const orphan = rec.track.parentId && rec.track.parentId !== id && !recs.has(rec.track.parentId);
        const file = rec.versions.find((v) => v.id === rec.currentVersionId)?.filename;
        await commit(orphan ? { ...rec, track: { ...rec.track, parentId: null, title: file ? titleFromFilename(file) : rec.track.title } } : rec);
        bin.delete(rec.id);
      }
      return toTrack(need(id));
    }
    const rec = [...recs.values()].find((r) => r.trashed?.some((t) => t.version.id === id));
    const gone = rec?.trashed?.find((t) => t.version.id === id);
    if (!rec || !gone) throw new ApiError(404, 'not_found', "That isn't in Recently deleted any more.");
    const { version, wasCurrent } = gone;
    await attach(version.file);
    const taken = rec.versions.some((v) => v.versionNumber === version.versionNumber);
    let versions = [...rec.versions, { ...version, trackId: rec.id }];
    // Its number was given to a newer export: count them again by date.
    if (taken) versions = versions.sort((a, b) => a.createdAt - b.createdAt).map((v, i) => ({ ...v, versionNumber: i + 1 }));
    const newest = rec.versions.every((v) => v.createdAt <= version.createdAt);
    const next: LocalRecord = {
      ...rec,
      versions,
      currentVersionId: wasCurrent && newest ? version.id : rec.currentVersionId,
      notes: [...rec.notes.map((n) => (n.versionId === null && gone.noteIds.includes(n.id) ? { ...n, versionId: version.id } : n)), ...(gone.notes ?? []).map((n) => ({ ...n, trackId: rec.id }))],
      trashed: rec.trashed!.filter((t) => t !== gone),
    };
    await commit(next);
    return toTrack(next);
  },

  /** Deletes for good: one entry, everything in Recently deleted, or what's been there long enough. */
  async purge(what: { id: string } | 'all' | 'expired') {
    const before = what === 'expired' ? Date.now() - TRASH_DAYS * 24 * 3600_000 : Infinity;
    const goes = (id: string, deletedAt: number) => deletedAt < before && (typeof what === 'string' || what.id === id);
    for (const rec of [...bin.values()]) if (bin.has(rec.id) && goes(rec.id, rec.deletedAt!)) for (const r of deletedWith(rec).reverse()) await erase(r);
    for (const rec of [...recs.values()]) {
      const gone = (rec.trashed ?? []).filter((t) => goes(t.version.id, t.deletedAt));
      if (!gone.length) continue;
      await commit({ ...need(rec.id), trashed: rec.trashed!.filter((t) => !gone.includes(t)) });
      for (const t of gone) await discard(t.version.file);
    }
  },

  /** The account is gone: everything it had here goes too, Recently deleted included. */
  async eraseAll() {
    for (const rec of [...recs.values(), ...bin.values()]) await erase(rec);
  },

  async setCurrent(id: string, versionId: string) {
    const rec = need(id);
    if (!rec.versions.some((v) => v.id === versionId)) throw new ApiError(404, 'not_found', 'Version not found.');
    const next = { ...rec, currentVersionId: versionId, track: { ...rec.track, updatedAt: Date.now() } };
    await commit(next);
    return toTrack(next);
  },

  /** Undefined when that was the only version, so the song is gone. */
  async deleteVersion(id: string, versionId: string): Promise<Track | undefined> {
    const rec = need(id);
    const gone = rec.versions.find((v) => v.id === versionId);
    if (!gone) throw new ApiError(404, 'not_found', 'Version not found.');
    const versions = rec.versions.filter((v) => v.id !== versionId);
    if (!versions.length) {
      await local.remove(id);
      return undefined;
    }
    const next = {
      ...rec,
      versions,
      currentVersionId: rec.currentVersionId === versionId ? [...versions].sort(byNewest)[0]!.id : rec.currentVersionId,
      // A version's notes go with it.
      notes: rec.notes.filter((n) => n.versionId !== versionId),
      trashed: [
        ...(rec.trashed ?? []),
        { version: gone, deletedAt: Date.now(), wasCurrent: rec.currentVersionId === versionId, noteIds: [], notes: rec.notes.filter((n) => n.versionId === versionId) },
      ],
      track: { ...rec.track, updatedAt: Date.now() },
    };
    await commit(next);
    return toTrack(next);
  },

  async patchVersion(id: string, versionId: string, p: VersionPatch): Promise<TrackVersion> {
    const rec = need(id);
    const v = rec.versions.find((x) => x.id === versionId);
    if (!v) throw new ApiError(404, 'not_found', 'Version not found.');
    const next: LocalVersion = { ...v, durationMs: p.durationMs ?? v.durationMs, peaks: p.peaks ?? v.peaks };
    const bars = p.bars !== undefined ? p.bars : !v.bars && p.fileBars ? p.fileBars : undefined;
    if (bars !== undefined) {
      next.bars = bars;
      if (bars?.bpm && !v.bpmManual) next.bpm = bars.bpm;
    }
    if (p.analysis) {
      const a = p.analysis;
      if (!v.bpmManual) next.bpm = next.bars?.bpm ?? a.bpm ?? null;
      if (!v.keyManual) next.key = a.key ?? null;
      Object.assign(next, { lufs: a.lufs ?? null, peakDb: a.peakDb ?? null, sampleRate: a.sampleRate ?? v.sampleRate, channels: a.channels ?? v.channels, analyzed: true });
    }
    // Typed values stick; clearing one asks for it to be detected again.
    if (p.bpm !== undefined) Object.assign(next, p.bpm === null ? { bpm: next.bars?.bpm ?? null, bpmManual: false, analyzed: false } : { bpm: roundBpm(p.bpm), bpmManual: true });
    if (p.key !== undefined) Object.assign(next, p.key ? { key: p.key, keyManual: true } : { key: null, keyManual: false, analyzed: false });
    if (p.label !== undefined) next.label = p.label;
    if (p.name !== undefined) next.name = p.name;
    if (p.madeFor !== undefined) next.madeFor = p.madeFor;
    if (p.flares) next.flares = p.flares;
    await commit({ ...rec, versions: rec.versions.map((x) => (x.id === versionId ? next : x)) });
    return toVersion(next);
  },

  async setCover(id: string, body: Blob | Uint8Array, type: string) {
    const old = need(id).cover;
    const name = `${newId()}.${type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : type === 'image/heic' ? 'heic' : 'jpg'}`;
    await putImage(name, body);
    await attach(name);
    const rec = need(id);
    const next = { ...rec, cover: name };
    await commit(next);
    if (old) await discard(old);
    return toTrack(next);
  },
  async removeCover(id: string) {
    const rec = need(id);
    const next = { ...rec, cover: null };
    await commit(next);
    if (rec.cover) await discard(rec.cover);
    return toTrack(next);
  },

  notes: async (trackId: string) => [...need(trackId).notes].sort((a, b) => a.atMs - b.atMs),
  todos: () => [...recs.values()].flatMap((r) => r.notes).filter((n) => n.kind === 'todo' && (n.doneAt == null || n.doneAt > Date.now() - DONE_KEEP_MS)),
  async addNote(input: { trackId: string; versionId: string | null; atMs: number; endMs?: number | null; kind?: NoteKind; body: string }): Promise<Note> {
    const rec = need(input.trackId);
    const note: Note = {
      id: newId(),
      trackId: rec.id,
      versionId: input.versionId,
      kind: input.kind ?? 'comment',
      atMs: input.atMs,
      endMs: input.endMs != null && input.endMs > input.atMs ? input.endMs : null,
      body: input.body.trim(),
      doneAt: null,
      doneVersionId: null,
      authorName: null,
      createdAt: Date.now(),
    };
    await commit({ ...rec, notes: [...rec.notes, note] });
    return note;
  },
  async updateNote(id: string, p: { versionId?: string; body?: string; atMs?: number; endMs?: number | null; kind?: NoteKind; done?: boolean }): Promise<Note> {
    const rec = [...recs.values()].find((r) => r.notes.some((n) => n.id === id));
    const n = rec?.notes.find((x) => x.id === id);
    if (!rec || !n) throw new ApiError(404, 'not_found', 'Note not found.');
    const next: Note = { ...n, versionId: rec.versions.some((v) => v.id === p.versionId) ? p.versionId! : n.versionId, body: p.body?.trim() || n.body, atMs: p.atMs ?? n.atMs, endMs: p.endMs !== undefined ? p.endMs : n.endMs, kind: p.kind ?? n.kind };
    if (next.endMs != null && next.endMs <= next.atMs) next.endMs = null;
    if (p.done === true && n.doneAt == null) Object.assign(next, { doneAt: Date.now(), doneVersionId: rec.currentVersionId });
    else if (p.done === false) Object.assign(next, { doneAt: null, doneVersionId: null });
    await commit({ ...rec, notes: rec.notes.map((x) => (x.id === id ? next : x)) });
    return next;
  },
  async deleteNote(id: string) {
    const rec = [...recs.values()].find((r) => r.notes.some((n) => n.id === id));
    if (rec) await commit({ ...rec, notes: rec.notes.filter((n) => n.id !== id) });
  },

  /** File under another song on this device as a stem, or null for its own song. */
  async setParent(id: string, parentId: string | null): Promise<Track> {
    const rec = need(id);
    if (parentId) {
      if (!isLocalId(parentId)) throw cloudOnly('This song is only on this device.');
      const parent = need(parentId);
      if (parentId === id || parent.track.parentId || [...recs.values()].some((r) => r.track.parentId === id)) throw new ApiError(400, 'bad_parent', "That song can't hold stems.");
    }
    // Named by its part under a song, by its file on its own (the server does the same).
    const current = rec.versions.find((v) => v.id === rec.currentVersionId);
    const title = parentId
      ? (new StemMatcher(namesOf(need(parentId)).map((key) => ({ id: parentId, key }))).match(rec.track.title)?.stemTitle ?? rec.track.title)
      : rec.track.parentId && current
        ? titleFromFilename(current.filename)
        : rec.track.title;
    const next = { ...rec, ownSong: !parentId, track: { ...rec.track, title, parentId, suggestedParentId: null } };
    await commit(next);
    return toTrack(next);
  },

  /** Fold a song into another one on this device as its versions; returns that song. */
  async merge(id: string, songId: string, title?: string): Promise<Track> {
    const from = need(id);
    if (!isLocalId(songId)) throw cloudOnly('This song is only on this device.');
    const into = need(songId);
    if (id === songId) throw new ApiError(400, 'bad_target', "Can't merge into that song.");
    const versions = [...into.versions, ...from.versions.map((v) => ({ ...v, trackId: songId }))]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((v, i) => ({ ...v, versionNumber: i + 1 }));
    const a = into.track;
    const b = from.track;
    const [mine, theirs] = [generalNotes(a), generalNotes(b)];
    const joined = {
      notes: undefined,
      notesText: [mine.text.trim(), theirs.text.trim()].filter(Boolean).join('\n\n'),
      notesBullets: [mine.bullets.trim(), theirs.bullets.trim()].filter(Boolean).join('\n'),
    };
    const next: LocalRecord = {
      ...into,
      versions,
      currentVersionId: versions[versions.length - 1]!.id,
      notes: [...into.notes, ...from.notes.map((n) => ({ ...n, trackId: songId }))],
      trashed: [...(into.trashed ?? []), ...(from.trashed ?? [])],
      cover: into.cover ?? from.cover,
      track: {
        ...a,
        title: title?.trim() || a.title,
        ...joined,
        tagIds: [...new Set([...a.tagIds, ...b.tagIds])],
        artist: a.artist ?? b.artist,
        album: a.album ?? b.album,
        genre: a.genre ?? b.genre,
        year: a.year ?? b.year,
        producer: a.producer ?? b.producer,
        vocalist: a.vocalist ?? b.vocalist,
        samples: a.samples ?? b.samples,
        favoriteAt: a.favoriteAt ?? b.favoriteAt,
        updatedAt: Date.now(),
      },
    };
    await commit(next);
    for (const s of [...recs.values()].filter((r) => r.track.parentId === id)) await commit({ ...s, track: { ...s.track, parentId: songId } });
    await deleteRecord(id);
    recs.delete(id);
    if (from.cover && next.cover !== from.cover) await discard(from.cover);
    return toTrack(next);
  },

  /** Take one version out of its song: as a stem of it, or as its own song. Its notes go with it. */
  async split(id: string, versionId: string, as: 'stem' | 'song'): Promise<SplitVersionResponse> {
    const rec = need(id);
    const v = rec.versions.find((x) => x.id === versionId);
    if (!v) throw new ApiError(404, 'not_found', 'Version not found.');
    const versions = rec.versions.filter((x) => x.id !== versionId);
    if (!versions.length) throw new ApiError(400, 'only_version', "It's the song's only version.");
    const madeId = newId();
    const made: LocalRecord = {
      ...rec,
      id: madeId,
      ownSong: true,
      versions: [{ ...v, trackId: madeId, versionNumber: 1 }],
      currentVersionId: v.id,
      notes: rec.notes.filter((n) => n.versionId === versionId).map((n) => ({ ...n, trackId: madeId })),
      trashed: [],
      cover: null,
      track: {
        ...rec.track,
        title: titleFromFilename(v.filename),
        statusAuto: true,
        tagIds: [],
        notes: undefined,
        notesText: '',
        notesBullets: '',
        artist: null,
        album: null,
        genre: null,
        year: null,
        producer: null,
        vocalist: null,
        samples: null,
        favoriteAt: null,
        parentId: null,
        suggestedParentId: null,
        createdAt: v.createdAt,
        updatedAt: v.createdAt,
      },
    };
    // The new one first: if this stops halfway, nothing is lost.
    await commit(made);
    await commit({
      ...rec,
      versions,
      currentVersionId: rec.currentVersionId === versionId ? [...versions].sort(byNewest)[0]!.id : rec.currentVersionId,
      notes: rec.notes.filter((n) => n.versionId !== versionId),
    });
    if (as === 'stem') await local.setParent(madeId, rec.track.parentId ?? id);
    return { from: toTrack(need(id)), made: toTrack(need(madeId)) };
  },

  /** Everything needed to upload a song: its versions oldest first, cover and notes. */
  async exportSong(id: string) {
    const rec = need(id);
    return {
      track: toTrack(rec),
      notes: rec.notes,
      versions: [...rec.versions]
        .sort((a, b) => a.versionNumber - b.versionNumber)
        .map((v) => ({ version: toVersion(v), read: () => readAudio(v.file, v.filename, v.mime, v.sizeBytes) })),
      cover: rec.cover
        ? {
            body: await readImage(rec.cover),
            type: rec.cover.endsWith('.png') ? 'image/png' : rec.cover.endsWith('.webp') ? 'image/webp' : rec.cover.endsWith('.heic') ? 'image/heic' : 'image/jpeg',
          }
        : null,
    };
  },
};
