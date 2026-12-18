import { StemMatcher } from "../../../shared/stems.ts";
import { titleKey } from "../../../shared/types.ts";
import { deleteObjects } from "./library.ts";

type Row = {
	id: string;
	title: string;
	title_key: string;
	parent_id: string | null;
	suggested_parent_id: string | null;
	stem_lock: number;
	status_auto: number;
	status: string;
	notes: string | null;
	cover_key: string | null;
	created_at: number;
};

/**
 * Fold `sources` into `target`: their versions, notes, tags, collection spots, share links and stems
 * move over, versions are renumbered by export date and the newest becomes current.
 */
export async function mergeTracks(DB: D1Database, bucket: R2Bucket, target: Row, sources: Row[], waitUntil: (p: Promise<unknown>) => void) {
	if (!sources.length) return;
	const stmts: D1PreparedStatement[] = [];
	let notes = target.notes ?? "";
	let cover = target.cover_key;
	let manual = target.status_auto ? null : target.status;
	const orphanCovers: string[] = [];
	for (const s of sources) {
		if (s.notes?.trim() && !notes.includes(s.notes.trim())) notes = notes.trim() ? `${notes.trim()}\n\n${s.notes.trim()}` : s.notes.trim();
		if (!cover && s.cover_key) cover = s.cover_key;
		else if (s.cover_key) orphanCovers.push(s.cover_key);
		if (!manual && !s.status_auto) manual = s.status;
		stmts.push(
			DB.prepare("UPDATE track_versions SET track_id = ?1 WHERE track_id = ?2").bind(target.id, s.id),
			DB.prepare("UPDATE notes SET track_id = ?1 WHERE track_id = ?2").bind(target.id, s.id),
			DB.prepare("INSERT OR IGNORE INTO track_tags (track_id, tag_id) SELECT ?1, tag_id FROM track_tags WHERE track_id = ?2").bind(target.id, s.id),
			DB.prepare("INSERT OR IGNORE INTO pack_tracks (pack_id, track_id, position) SELECT pack_id, ?1, position FROM pack_tracks WHERE track_id = ?2").bind(
				target.id,
				s.id,
			),
			DB.prepare("UPDATE shares SET target_id = ?1 WHERE kind = 'track' AND target_id = ?2").bind(target.id, s.id),
			DB.prepare("UPDATE tracks SET parent_id = ?1 WHERE parent_id = ?2").bind(target.id, s.id),
			DB.prepare("UPDATE tracks SET suggested_parent_id = ?1 WHERE suggested_parent_id = ?2").bind(target.id, s.id),
			DB.prepare("DELETE FROM tracks WHERE id = ?").bind(s.id),
		);
	}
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
			   notes = ?2, cover_key = ?3
			 WHERE id = ?1`,
		).bind(target.id, notes, cover),
	);
	if (manual) stmts.push(DB.prepare("UPDATE tracks SET status = ?, status_auto = 0 WHERE id = ?").bind(manual, target.id));
	await DB.batch(stmts);
	if (orphanCovers.length) waitUntil(deleteObjects(bucket, orphanCovers));
}

export interface RegroupResult {
	/** Track ids that were filed as (or merged into) stems. */
	filed: number;
	suggested: number;
	merged: number;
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
	const result: RegroupResult = { filed: 0, suggested: 0, merged: 0 };
	let rows = await load();

	if (opts.mergeDuplicates) {
		const groups = new Map<string, Row[]>();
		for (const r of rows) {
			if (r.parent_id || r.stem_lock) continue;
			const k = titleKey(r.title);
			groups.set(k, [...(groups.get(k) ?? []), r]);
		}
		for (const [k, g] of groups) {
			if (g.length < 2) {
				if (g[0] && g[0].title_key !== k) await DB.prepare("UPDATE tracks SET title_key = ? WHERE id = ?").bind(k, g[0].id).run();
				continue;
			}
			// Keep the oldest row (its notes/links), titled with the cleanest name in the group.
			const [target, ...rest] = g;
			const clean = g.find((r) => r.title.toLowerCase().replace(/[\s_-]+/g, " ").trim() === k)?.title ?? target!.title;
			await DB.prepare("UPDATE tracks SET title = ?, title_key = ? WHERE id = ?").bind(clean, k, target!.id).run();
			await mergeTracks(DB, env.BUCKET, target!, rest, opts.waitUntil);
			result.merged += rest.length;
		}
		if (result.merged) rows = await load();
	}

	const hasStems = new Set(rows.filter((r) => r.parent_id).map((r) => r.parent_id!));
	const top = rows.filter((r) => !r.parent_id);
	const all = new StemMatcher(top.map((r) => ({ id: r.id, key: r.title_key })));
	const candidates = top.filter((r) => !r.stem_lock && !hasStems.has(r.id));
	// A track that is itself clearly a stem can't be another stem's song ("chowa bass less muddy" → chowa).
	const sureStems = new Set(candidates.filter((r) => all.match(r.title, r.id)?.sure).map((r) => r.id));
	const matcher = new StemMatcher(top.filter((r) => !sureStems.has(r.id)).map((r) => ({ id: r.id, key: r.title_key })));

	// Existing stems by song + name, so a new "drums" becomes a version of the old one.
	const stemsBySong = new Map<string, Row>();
	for (const r of rows) if (r.parent_id) stemsBySong.set(`${r.parent_id}\u0000${r.title_key}`, r);

	for (const r of candidates) {
		const m = matcher.match(r.title, r.id);
		if (!m) continue;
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
			await mergeTracks(DB, env.BUCKET, existing, [r], opts.waitUntil);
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

/** Make `track` a stem of `songId` (owner confirmed), naming it by what follows the song's name. */
export async function fileAsStem(env: Env, userId: string, trackId: string, songId: string, waitUntil: (p: Promise<unknown>) => void) {
	const { DB } = env;
	const [track, song] = await Promise.all([
		DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ?").bind(trackId, userId).first<Row>(),
		DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ? AND parent_id IS NULL").bind(songId, userId).first<Row>(),
	]);
	if (!track || !song || track.id === song.id) return false;
	// Its own stems (if any) move up to the new song.
	const m = new StemMatcher([{ id: song.id, key: song.title_key }]).match(track.title);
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
	if (existing) await mergeTracks(DB, env.BUCKET, existing, [{ ...track, parent_id: song.id }], waitUntil);
	return true;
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
	const title = t?.parent_id && row.filename ? row.filename.replace(/\.[^.]+$/, "").trim() : t!.title;
	await DB.prepare("UPDATE tracks SET parent_id = NULL, suggested_parent_id = NULL, stem_lock = 1, title = ?, title_key = ? WHERE id = ?")
		.bind(title, titleKey(title), trackId)
		.run();
	return true;
}
