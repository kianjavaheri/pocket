import { StemMatcher } from "../../../shared/stems.ts";
import { stripAudioExt, stripTitleTrailers, tempoKeyFromFilename, titleFromFilename, titleKey } from "../../../shared/types.ts";
import { newId } from "../context.ts";
import { type VersionRow, deleteObjects, notesOfRow } from "./library.ts";

type Row = {
	id: string;
	title: string;
	title_key: string;
	parent_id: string | null;
	suggested_parent_id: string | null;
	stem_lock: number;
	status_auto: number;
	no_status: number;
	status: string;
	notes: string | null;
	notes_style: string | null;
	notes_bullets: string | null;
	cover_key: string | null;
	created_at: number;
};

const joinNotes = (a: string, b: string, gap: string) => (!b.trim() || a.includes(b.trim()) ? a : a.trim() ? `${a.trim()}${gap}${b.trim()}` : b.trim());

/**
 * Fold `sources` into `target`: their versions, notes, tags, collection spots, share links and stems
 * move over, versions are renumbered by export date and the newest becomes current. Returns which
 * versions were dropped as identical, and the one kept for each.
 */
export async function mergeTracks(DB: D1Database, bucket: R2Bucket, into: Row, sources: Row[], waitUntil: (p: Promise<unknown>) => void): Promise<Map<string, string>> {
	if (!sources.length) return new Map();
	// As it is now: an earlier merge in the same run may have added notes or a cover to it.
	const target = (await DB.prepare("SELECT * FROM tracks WHERE id = ?").bind(into.id).first<Row>()) ?? into;
	const stmts: D1PreparedStatement[] = [];
	let { text, bullets } = notesOfRow(target);
	let cover = target.cover_key;
	const picked = (r: Row) => (r.no_status ? "none" : r.status_auto ? null : r.status);
	let manual = picked(target);
	const orphanCovers: string[] = [];
	for (const s of sources) {
		const theirs = notesOfRow(s);
		text = joinNotes(text, theirs.text, "\n\n");
		bullets = joinNotes(bullets, theirs.bullets, "\n");
		if (!cover && s.cover_key) cover = s.cover_key;
		else if (s.cover_key) orphanCovers.push(s.cover_key);
		manual ??= picked(s);
		stmts.push(
			DB.prepare("UPDATE track_versions SET track_id = ?1 WHERE track_id = ?2").bind(target.id, s.id),
			DB.prepare("UPDATE notes SET track_id = ?1 WHERE track_id = ?2").bind(target.id, s.id),
			DB.prepare("INSERT OR IGNORE INTO track_tags (track_id, tag_id) SELECT ?1, tag_id FROM track_tags WHERE track_id = ?2").bind(target.id, s.id),
			DB.prepare("INSERT OR IGNORE INTO pack_tracks (pack_id, track_id, position) SELECT pack_id, ?1, position FROM pack_tracks WHERE track_id = ?2").bind(
				target.id,
				s.id,
			),
			DB.prepare("UPDATE shares SET target_id = ?1 WHERE kind = 'track' AND target_id = ?2").bind(target.id, s.id),
			// Stems only ever sit directly under a song: joining a stem, they go to that stem's song.
			DB.prepare("UPDATE tracks SET parent_id = ?1 WHERE parent_id = ?2").bind(target.parent_id ?? target.id, s.id),
			DB.prepare("UPDATE tracks SET suggested_parent_id = ?1 WHERE suggested_parent_id = ?2").bind(target.id, s.id),
			// Song details the target doesn't have yet come along (artist, album…); the target's own win.
			DB.prepare(
				`UPDATE tracks SET
				   artist = COALESCE(artist, (SELECT artist FROM tracks WHERE id = ?2)),
				   album = COALESCE(album, (SELECT album FROM tracks WHERE id = ?2)),
				   genre = COALESCE(genre, (SELECT genre FROM tracks WHERE id = ?2)),
				   year = COALESCE(year, (SELECT year FROM tracks WHERE id = ?2)),
				   producer = COALESCE(producer, (SELECT producer FROM tracks WHERE id = ?2)),
				   vocalist = COALESCE(vocalist, (SELECT vocalist FROM tracks WHERE id = ?2)),
				   samples = COALESCE(samples, (SELECT samples FROM tracks WHERE id = ?2)),
				   favorite_at = COALESCE(favorite_at, (SELECT favorite_at FROM tracks WHERE id = ?2))
				 WHERE id = ?1`,
			).bind(target.id, s.id),
			DB.prepare("DELETE FROM tracks WHERE id = ?").bind(s.id),
		);
	}
	await DB.batch(stmts);
	stmts.length = 0;
	// Don't open on an empty side when what came along is on the other one.
	const list = target.notes_style === "list";
	const style = (list ? bullets : text).trim() || !(list ? text : bullets).trim() ? (list ? "list" : "text") : list ? "text" : "list";
	// The same render saved under two names ("flies" and "flies 156BPM C#m") is one version, not two.
	const dropped = await dropDuplicateVersions(DB, target.id, waitUntil, bucket);
	stmts.push(
		DB.prepare(
			`UPDATE track_versions SET version_number = (
			   SELECT COUNT(*) FROM track_versions o WHERE o.track_id = ?1
			     AND (o.created_at < track_versions.created_at OR (o.created_at = track_versions.created_at AND o.id <= track_versions.id)))
			 WHERE track_id = ?1`,
		).bind(target.id),
		DB.prepare(
			`UPDATE tracks SET
			   current_version_id = (SELECT id FROM track_versions WHERE track_id = ?1 AND status = 'ready' ORDER BY created_at DESC, id DESC LIMIT 1),
			   updated_at = MAX(updated_at, COALESCE((SELECT MAX(created_at) FROM track_versions WHERE track_id = ?1 AND status = 'ready'), 0)),
			   notes = ?2, cover_key = ?3, notes_bullets = ?4, notes_style = ?5
			 WHERE id = ?1`,
		).bind(target.id, text, cover, bullets, style),
	);
	if (manual === "none") stmts.push(DB.prepare("UPDATE tracks SET no_status = 1, status_auto = 0 WHERE id = ?").bind(target.id));
	else if (manual) stmts.push(DB.prepare("UPDATE tracks SET status = ?, status_auto = 0 WHERE id = ?").bind(manual, target.id));
	await DB.batch(stmts);
	if (orphanCovers.length) waitUntil(deleteObjects(bucket, orphanCovers));
	return dropped;
}

/**
 * Are two stored files the same bytes? Every upload is sent in parts of the same size, so equal files
 * have equal etags. Size, waveform and loudness alone can't tell: turn the hats up a little on a loud
 * master and all three round to the same numbers.
 */
export async function sameAudio(bucket: R2Bucket, a: string, b: string): Promise<boolean> {
	const [x, y] = await Promise.all([bucket.head(a), bucket.head(b)]);
	return !!x && !!y && x.size === y.size && x.etag === y.etag;
}

type VersionLite = { id: string; r2_key: string; bpm: number | null; bpm_manual: number; musical_key: string | null; key_manual: number; size_bytes: number; peaks: string; bars: string | null; label: string | null; name: string | null; made_for: string | null; flares: string | null };

/**
 * Delete versions of a track whose audio is identical to an earlier version, keeping the earlier one.
 * Names, tempo, key and bars someone set on the dropped copy move to the kept one. Returns dropped id → kept id.
 */
async function dropDuplicateVersions(DB: D1Database, trackId: string, waitUntil: (p: Promise<unknown>) => void, bucket: R2Bucket): Promise<Map<string, string>> {
	const { results } = await DB.prepare(
		`SELECT id, r2_key, bpm, bpm_manual, musical_key, key_manual, size_bytes, peaks, bars, label, name, made_for, flares FROM track_versions
		 WHERE track_id = ? AND status = 'ready' AND peaks IS NOT NULL ORDER BY created_at, id`,
	)
		.bind(trackId)
		.all<VersionLite>();
	const kept: VersionLite[] = [];
	const dups: (VersionLite & { keep_id: string })[] = [];
	for (const v of results) {
		let same: VersionLite | undefined;
		for (const k of kept) {
			if (k.size_bytes === v.size_bytes && k.peaks === v.peaks && (await sameAudio(bucket, k.r2_key, v.r2_key))) {
				same = k;
				break;
			}
		}
		if (same) dups.push({ ...v, keep_id: same.id });
		else kept.push(v);
	}
	if (!dups.length) return new Map();
	const stmts: D1PreparedStatement[] = [];
	for (const d of dups) {
		const keep = d.keep_id;
		if (d.bpm_manual) stmts.push(DB.prepare("UPDATE track_versions SET bpm = ?, bpm_manual = 1 WHERE id = ? AND bpm_manual = 0").bind(d.bpm, keep));
		if (d.key_manual) stmts.push(DB.prepare("UPDATE track_versions SET musical_key = ?, key_manual = 1 WHERE id = ? AND key_manual = 0").bind(d.musical_key, keep));
		if (d.bars) stmts.push(DB.prepare("UPDATE track_versions SET bars = ?1 WHERE id = ?2 AND (bars IS NULL OR (json_extract(?1, '$.manual') = 1 AND json_extract(bars, '$.manual') IS NULL))").bind(d.bars, keep));
		if (d.label || d.name) stmts.push(DB.prepare("UPDATE track_versions SET label = COALESCE(label, ?), name = COALESCE(name, ?) WHERE id = ?").bind(d.label, d.name, keep));
		if (d.flares) stmts.push(DB.prepare("UPDATE track_versions SET flares = COALESCE(flares, ?) WHERE id = ?").bind(d.flares, keep));
		if (d.made_for) stmts.push(DB.prepare("UPDATE track_versions SET made_for = COALESCE(made_for, ?) WHERE id = ?").bind(d.made_for, keep));
		stmts.push(
			DB.prepare("UPDATE track_versions SET made_for = ?1 WHERE made_for = ?2").bind(keep, d.id),
			DB.prepare("UPDATE notes SET version_id = ?1 WHERE version_id = ?2").bind(keep, d.id),
			DB.prepare("UPDATE notes SET done_version_id = ?1 WHERE done_version_id = ?2").bind(keep, d.id),
			DB.prepare("DELETE FROM track_versions WHERE id = ?").bind(d.id),
		);
	}
	await DB.batch(stmts);
	waitUntil(deleteObjects(bucket, dups.map((d) => d.r2_key)));
	return new Map(dups.map((d) => [d.id, d.keep_id]));
}

/**
 * Every name each song goes by: its title, then the names its versions were exported under. Renaming
 * "chowa" to "Summer" in Pocket doesn't rename the project, so "chowa drums" still belongs to it.
 */
function songKeys(songs: Pick<Row, "id" | "title_key">[], filenames: { track_id: string; filename: string }[]) {
	const keys = songs.map((r) => ({ id: r.id, key: r.title_key }));
	const ids = new Set(songs.map((r) => r.id));
	const taken = new Set(keys.map((k) => k.key));
	for (const f of filenames) {
		const key = titleKey(titleFromFilename(f.filename));
		if (!ids.has(f.track_id) || taken.has(key)) continue; // a song actually called that wins
		taken.add(key);
		keys.push({ id: f.track_id, key });
	}
	return keys;
}


/**
 * Pin the tempo/key an export's name states ("flies 156BPM C#m.wav"), like a value typed in by hand.
 * A hedged key ("Bm or F#m") is left to detection. Values the owner typed win.
 */
export function titleTempoKey(DB: D1Database, v: { id: string; filename: string; bpm_manual: number; key_manual: number }): D1PreparedStatement[] {
	const { bpm, keys } = tempoKeyFromFilename(v.filename);
	const stmts: D1PreparedStatement[] = [];
	if (bpm != null && !v.bpm_manual) stmts.push(DB.prepare("UPDATE track_versions SET bpm = ?, bpm_manual = 1 WHERE id = ?").bind(bpm, v.id));
	if (keys.length === 1 && !v.key_manual) stmts.push(DB.prepare("UPDATE track_versions SET musical_key = ?, key_manual = 1 WHERE id = ?").bind(keys[0], v.id));
	return stmts;
}

/** Owner says `track` is another version of `songId`: fold it in (identical audio collapses). */
export async function mergeAsVersion(env: Env, userId: string, trackId: string, songId: string, waitUntil: (p: Promise<unknown>) => void) {
	const { DB } = env;
	const [track, song] = await Promise.all([
		DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ?").bind(trackId, userId).first<Row>(),
		DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ?").bind(songId, userId).first<Row>(),
	]);
	if (!track || !song || track.id === song.id || song.parent_id === track.id) return false;
	await mergeTracks(DB, env.BUCKET, song, [track], waitUntil);
	return true;
}

/**
 * The way back from `mergeAsVersion`: one version leaves its song and becomes a stem of it, or a song of
 * its own. Its notes go with it. Returns the new track's id (as a stem it may have been folded into one
 * of the same name, and then that track is gone), or null when it's the song's only version.
 */
export async function splitVersion(
	env: Env,
	userId: string,
	from: Pick<Row, "id" | "parent_id">,
	v: VersionRow,
	as: "stem" | "song",
	waitUntil: (p: Promise<unknown>) => void,
): Promise<string | null> {
	const { DB } = env;
	const next = await DB.prepare("SELECT id FROM track_versions WHERE track_id = ? AND id != ? AND status = 'ready' ORDER BY version_number DESC LIMIT 1")
		.bind(from.id, v.id)
		.first<{ id: string }>();
	if (!next) return null;
	const id = newId();
	const title = titleFromFilename(v.filename);
	await DB.batch([
		// Locked: the owner just said what this is, so it's never filed or merged by its name again.
		DB.prepare("INSERT INTO tracks (id, user_id, title, title_key, current_version_id, stem_lock, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)").bind(
			id,
			userId,
			title,
			titleKey(title),
			v.id,
			v.created_at,
			v.created_at,
		),
		DB.prepare("UPDATE track_versions SET track_id = ?, version_number = 1 WHERE id = ?").bind(id, v.id),
		DB.prepare("UPDATE notes SET track_id = ? WHERE version_id = ?").bind(id, v.id),
		DB.prepare("UPDATE tracks SET current_version_id = ? WHERE id = ? AND current_version_id = ?").bind(next.id, from.id, v.id),
	]);
	// Stems sit directly under a song: one split off a stem goes to that stem's song.
	if (as === "stem") await fileAsStem(env, userId, id, from.parent_id ?? from.id, waitUntil);
	return id;
}

export interface RegroupResult {
	/** Track ids that were filed as (or merged into) stems. */
	filed: number;
	suggested: number;
	merged: number;
	/** Versions dropped because the same audio was already there → the version kept. */
	replaced: Map<string, string>;
}

/**
 * File clear stems under their songs and flag likely ones for review. With `mergeDuplicates`, also fold
 * together songs whose titles normalize to the same name (libraries uploaded under older rules).
 * Owner decisions win: locked tracks and anything already under a song are left alone.
 */
export async function regroup(
	env: Env,
	userId: string,
	opts: { mergeDuplicates: boolean; waitUntil: (p: Promise<unknown>) => void },
): Promise<RegroupResult> {
	const { DB } = env;
	const load = async () =>
		(
			await DB.prepare(
				`SELECT id, title, title_key, parent_id, suggested_parent_id, stem_lock, status_auto, status, notes, cover_key, created_at
				 FROM tracks WHERE user_id = ? AND current_version_id IS NOT NULL ORDER BY created_at`,
			)
				.bind(userId)
				.all<Row>()
		).results;
	const result: RegroupResult = { filed: 0, suggested: 0, merged: 0, replaced: new Map() };
	const merge = async (into: Row, from: Row[]) => {
		for (const [gone, kept] of await mergeTracks(DB, env.BUCKET, into, from, opts.waitUntil)) result.replaced.set(gone, kept);
	};
	let rows = await load();

	if (opts.mergeDuplicates) {
		const versions = (
			await DB.prepare(
				`SELECT v.id, v.filename, v.bpm_manual, v.key_manual FROM track_versions v JOIN tracks t ON t.id = v.track_id
				 WHERE t.user_id = ? AND v.status = 'ready'`,
			)
				.bind(userId)
				.all<{ id: string; filename: string; bpm_manual: number; key_manual: number }>()
		).results;
		const pins = versions.flatMap((v) => titleTempoKey(DB, v));
		for (let i = 0; i < pins.length; i += 50) await DB.batch(pins.slice(i, i + 50));

		const groups = new Map<string, Row[]>();
		for (const r of rows) {
			if (r.parent_id || r.stem_lock) continue;
			const k = titleKey(r.title);
			groups.set(k, [...(groups.get(k) ?? []), r]);
		}
		for (const [k, g] of groups) {
			if (g.length < 2) {
				const row = g[0];
				if (row) {
					const clean = stripTitleTrailers(row.title);
					if (row.title_key !== k || clean !== row.title) {
						await DB.prepare("UPDATE tracks SET title = ?, title_key = ? WHERE id = ?").bind(clean, k, row.id).run();
					}
				}
				continue;
			}
			// Keep the oldest row (its notes/links), titled with the cleanest name in the group.
			const [target, ...rest] = g;
			const clean = stripTitleTrailers(g.find((r) => r.title.toLowerCase().replace(/[\s_-]+/g, " ").trim() === k)?.title ?? target!.title);
			await DB.prepare("UPDATE tracks SET title = ?, title_key = ? WHERE id = ?").bind(clean, k, target!.id).run();
			await merge(target!, rest);
			result.merged += rest.length;
		}
		rows = await load(); // merged rows and refreshed title keys
	}

	const hasStems = new Set(rows.filter((r) => r.parent_id).map((r) => r.parent_id!));
	const top = rows.filter((r) => !r.parent_id);
	const filenames = (
		await DB.prepare(
			"SELECT v.track_id, v.filename FROM track_versions v JOIN tracks t ON t.id = v.track_id WHERE t.user_id = ? AND v.status = 'ready' ORDER BY v.created_at DESC",
		)
			.bind(userId)
			.all<{ track_id: string; filename: string }>()
	).results;
	const all = new StemMatcher(songKeys(top, filenames));
	const candidates = top.filter((r) => !r.stem_lock && !hasStems.has(r.id));
	// A track that is itself clearly a stem can't be another stem's song ("chowa bass less muddy" → chowa).
	const sureStems = new Set(candidates.filter((r) => all.match(r.title, r.id)?.sure).map((r) => r.id));
	const matcher = new StemMatcher(songKeys(top.filter((r) => !sureStems.has(r.id)), filenames));

	// Existing stems by song + name, so a new "drums" becomes a version of the old one.
	const stemsBySong = new Map<string, Row>();
	for (const r of rows) if (r.parent_id) stemsBySong.set(`${r.parent_id}\u0000${r.title_key}`, r);
	// A stem renamed in Pocket still collects exports named the way it was.
	const stemById = new Map(rows.filter((r) => r.parent_id).map((r) => [r.id, r]));
	for (const f of filenames) {
		const stem = stemById.get(f.track_id);
		const m = stem && matcher.match(titleFromFilename(f.filename));
		const slot = stem && m && m.songId === stem.parent_id ? `${m.songId}\u0000${m.stemKey}` : null;
		if (slot && stem && !stemsBySong.has(slot)) stemsBySong.set(slot, stem);
	}

	for (const r of candidates) {
		const m = matcher.match(r.title, r.id);
		if (!m) {
			// Rules changed (e.g. "flies 140bpm" is now flies itself, not a maybe-stem): drop the question.
			if (r.suggested_parent_id) await DB.prepare("UPDATE tracks SET suggested_parent_id = NULL WHERE id = ?").bind(r.id).run();
			continue;
		}
		if (!m.sure) {
			if (r.suggested_parent_id !== m.songId) {
				await DB.prepare("UPDATE tracks SET suggested_parent_id = ? WHERE id = ?").bind(m.songId, r.id).run();
				result.suggested++;
			}
			continue;
		}
		const slot = `${m.songId}\u0000${m.stemKey}`;
		const existing = stemsBySong.get(slot);
		if (existing) {
			await merge(existing, [r]);
		} else {
			await DB.prepare("UPDATE tracks SET parent_id = ?, title = ?, title_key = ?, suggested_parent_id = NULL WHERE id = ?")
				.bind(m.songId, m.stemTitle, m.stemKey, r.id)
				.run();
			stemsBySong.set(slot, { ...r, parent_id: m.songId, title: m.stemTitle, title_key: m.stemKey });
		}
		result.filed++;
	}
	return result;
}

/**
 * Make `track` a stem of `songId` (owner confirmed), naming it by what follows the song's name. Null when that can't be;
 * otherwise the versions dropped because the same audio was already there → the version kept.
 */
export async function fileAsStem(env: Env, userId: string, trackId: string, songId: string, waitUntil: (p: Promise<unknown>) => void): Promise<Map<string, string> | null> {
	const { DB } = env;
	const [track, song] = await Promise.all([
		DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ?").bind(trackId, userId).first<Row>(),
		DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ? AND parent_id IS NULL").bind(songId, userId).first<Row>(),
	]);
	if (!track || !song || track.id === song.id) return null;
	// Its own stems (if any) move up to the new song.
	const names = await DB.prepare("SELECT track_id, filename FROM track_versions WHERE track_id = ? AND status = 'ready' ORDER BY created_at DESC")
		.bind(song.id)
		.all<{ track_id: string; filename: string }>();
	const m = new StemMatcher(songKeys([song], names.results)).match(track.title);
	const stemTitle = m?.stemTitle || track.title;
	const stemKey = m?.stemKey || titleKey(track.title);
	const existing = await DB.prepare("SELECT * FROM tracks WHERE parent_id = ? AND title_key = ? AND id != ?").bind(song.id, stemKey, track.id).first<Row>();
	await DB.batch([
		DB.prepare("UPDATE tracks SET parent_id = ?1 WHERE parent_id = ?2").bind(song.id, track.id),
		DB.prepare("UPDATE tracks SET parent_id = ?, title = ?, title_key = ?, suggested_parent_id = NULL, stem_lock = 0 WHERE id = ?").bind(
			song.id,
			stemTitle,
			stemKey,
			track.id,
		),
	]);
	return existing ? mergeTracks(DB, env.BUCKET, existing, [{ ...track, parent_id: song.id }], waitUntil) : new Map();
}

/** Owner says this is its own song: back to the top level under its file name, never auto-filed again. */
export async function makeOwnSong(env: Env, userId: string, trackId: string) {
	const { DB } = env;
	const row = await DB.prepare(
		`SELECT t.id, v.filename FROM tracks t LEFT JOIN track_versions v ON v.id = t.current_version_id WHERE t.id = ? AND t.user_id = ?`,
	)
		.bind(trackId, userId)
		.first<{ id: string; filename: string | null }>();
	if (!row) return false;
	const t = await DB.prepare("SELECT parent_id, title FROM tracks WHERE id = ?").bind(trackId).first<{ parent_id: string | null; title: string }>();
	const title = t?.parent_id && row.filename ? stripAudioExt(row.filename) : t!.title;
	await DB.prepare("UPDATE tracks SET parent_id = NULL, suggested_parent_id = NULL, stem_lock = 1, title = ?, title_key = ? WHERE id = ?")
		.bind(title, titleKey(title), trackId)
		.run();
	return true;
}
