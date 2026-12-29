// Recently deleted: a deleted song or version is kept as a snapshot of its rows (see migration 0009)
// for TRASH_DAYS, and put back row by row when restored.
import { titleFromFilename, titleKey, TRASH_DAYS, type TrashItem } from "../../../shared/types.ts";
import { type Ctx, deleteObjects, type TrackRow, type VersionRow } from "./library.ts";
import { signMediaUrl } from "./media.ts";

type Rows = Record<string, unknown>[];
/** Rows are kept whole, so columns added later need no change here. */
interface TrackData {
	/** The song first, then its stems. */
	tracks: TrackRow[];
	versions: VersionRow[];
	notes: Rows;
	track_tags: Rows;
	pack_tracks: Rows;
	shares: Rows;
}
interface VersionData {
	song: { id: string; title: string };
	version: VersionRow;
	/** Notes that were made on it. (Until December 2026 only which ones they were: they stayed with the song.) */
	notes?: Rows;
	noteIds?: string[];
	wasCurrent: boolean;
}
type TrashRow = { id: string; user_id: string; kind: "track" | "version"; title: string; data: string; size_bytes: number; deleted_at: number };

/** D1 holds 2 MB per value. Waveforms are the bulk, and the apps measure missing ones again. */
const MAX_DATA = 1_800_000;
const pack = (data: TrackData | VersionData): string => {
	const full = JSON.stringify(data);
	return full.length < MAX_DATA ? full : JSON.stringify(data, (k, v) => (k === "peaks" ? null : v));
};

const put = (DB: D1Database, userId: string, id: string, kind: TrashRow["kind"], title: string, data: TrackData | VersionData, size: number) =>
	DB.prepare("INSERT OR REPLACE INTO trash (id, user_id, kind, title, data, size_bytes, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, userId, kind, title, pack(data), size, Date.now());

/** Statement that keeps a song and its stems; null when there's no finished audio in it to keep. */
export async function trashTrack(DB: D1Database, t: TrackRow): Promise<D1PreparedStatement | null> {
	const family = "(SELECT id FROM tracks WHERE id = ?1 OR parent_id = ?1)";
	const [tracks, versions, notes, tags, packs, shares] = await DB.batch([
		DB.prepare("SELECT * FROM tracks WHERE id = ?1 OR parent_id = ?1 ORDER BY id != ?1").bind(t.id),
		DB.prepare(`SELECT * FROM track_versions WHERE status = 'ready' AND track_id IN ${family}`).bind(t.id),
		DB.prepare(`SELECT * FROM notes WHERE track_id IN ${family}`).bind(t.id),
		DB.prepare(`SELECT * FROM track_tags WHERE track_id IN ${family}`).bind(t.id),
		DB.prepare(`SELECT * FROM pack_tracks WHERE track_id IN ${family}`).bind(t.id),
		DB.prepare(`SELECT * FROM shares WHERE kind = 'track' AND target_id IN ${family}`).bind(t.id),
	]);
	const data = {
		tracks: tracks!.results,
		versions: versions!.results,
		notes: notes!.results,
		track_tags: tags!.results,
		pack_tracks: packs!.results,
		shares: shares!.results,
	} as unknown as TrackData;
	if (!data.versions.length) return null;
	return put(DB, t.user_id, t.id, "track", t.title, data, data.versions.reduce((n, v) => n + v.size_bytes, 0));
}

export async function trashVersion(DB: D1Database, t: TrackRow, v: VersionRow): Promise<D1PreparedStatement> {
	const { results } = await DB.prepare("SELECT * FROM notes WHERE version_id = ?").bind(v.id).all();
	const data: VersionData = { song: { id: t.id, title: t.title }, version: v, notes: results, wasCurrent: t.current_version_id === v.id };
	return put(DB, t.user_id, v.id, "version", t.title, data, v.size_bytes);
}

/** Inserts whole rows, skipping ones that are back already (anything else wrong fails the whole restore). `where` can test the row (`value`). */
function insertRows(DB: D1Database, table: string, rows: object[], where = "1"): D1PreparedStatement[] {
	if (!rows.length) return [];
	const cols = Object.keys(rows[0]!).filter((c) => /^[a-z0-9_]+$/.test(c));
	return [
		DB.prepare(
			`INSERT INTO ${table} (${cols.join(", ")}) SELECT ${cols.map((c) => `json_extract(value, '$.${c}')`).join(", ")} FROM json_each(?) WHERE ${where} ON CONFLICT DO NOTHING`,
		).bind(JSON.stringify(rows)),
	];
}
const exists = (table: string, column: string) => `EXISTS (SELECT 1 FROM ${table} WHERE id = json_extract(value, '$.${column}'))`;

const find = (DB: D1Database, userId: string, id: string, kind?: TrashRow["kind"]) =>
	DB.prepare("SELECT * FROM trash WHERE id = ?1 AND user_id = ?2 AND (?3 IS NULL OR kind = ?3)")
		.bind(id, userId, kind ?? null)
		.first<TrashRow>();

/** Puts it back the way it was. Returns the song it's in, or null if it isn't in the trash (any more). */
export async function restore(DB: D1Database, userId: string, id: string): Promise<string | null> {
	const row = await find(DB, userId, id);
	if (!row) return null;
	const done = DB.prepare("DELETE FROM trash WHERE id = ? AND user_id = ?").bind(id, userId);

	if (row.kind === "track") {
		const d = JSON.parse(row.data) as TrackData;
		const song = d.tracks[0]!;
		if (song.parent_id) {
			// A stem whose song is gone comes back as its own song, under its file's name ("drums" alone says little).
			const parent = await DB.prepare("SELECT 1 FROM tracks WHERE id = ? AND parent_id IS NULL").bind(song.parent_id).first();
			if (!parent) {
				const current = d.versions.find((v) => v.id === song.current_version_id) ?? d.versions[0]!;
				song.parent_id = null;
				song.title = titleFromFilename(current.filename);
				song.title_key = titleKey(song.title);
			}
		}
		await DB.batch([
			// Song before stems: they point at it.
			...insertRows(DB, "tracks", [song]),
			...insertRows(DB, "tracks", d.tracks.slice(1)),
			...insertRows(DB, "track_versions", d.versions),
			...insertRows(DB, "notes", d.notes),
			// Tags and collections may have been deleted meanwhile.
			...insertRows(DB, "track_tags", d.track_tags, exists("tags", "tag_id")),
			...insertRows(DB, "pack_tracks", d.pack_tracks, exists("packs", "pack_id")),
			...insertRows(DB, "shares", d.shares),
			done,
		]);
		return song.id;
	}

	const d = JSON.parse(row.data) as VersionData;
	const v = d.version;
	const load = () => DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ?").bind(d.song.id, userId).first<TrackRow>();
	let song = await load();
	// The whole song was deleted after this version: bring that back first.
	if (!song && (await find(DB, userId, d.song.id, "track"))) {
		await restore(DB, userId, d.song.id);
		song = await load();
	}
	const stmts: D1PreparedStatement[] = [];
	if (!song) {
		// Gone for good, or merged into another song: this version starts it again.
		stmts.push(
			DB.prepare("INSERT INTO tracks (id, user_id, title, title_key, stem_lock, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").bind(
				d.song.id,
				userId,
				d.song.title,
				titleKey(d.song.title),
				v.created_at,
				v.created_at,
			),
		);
	}
	const { results: others } = await DB.prepare("SELECT version_number, created_at FROM track_versions WHERE track_id = ? AND status = 'ready'")
		.bind(d.song.id)
		.all<{ version_number: number; created_at: number }>();
	stmts.push(...insertRows(DB, "track_versions", [v]));
	if (others.some((o) => o.version_number === v.version_number)) {
		// Its number was given to a newer export: count them again by date.
		stmts.push(
			DB.prepare(
				`UPDATE track_versions SET version_number = (
				   SELECT COUNT(*) FROM track_versions o WHERE o.track_id = ?1 AND o.status = 'ready'
				     AND (o.created_at < track_versions.created_at OR (o.created_at = track_versions.created_at AND o.id <= track_versions.id)))
				 WHERE track_id = ?1 AND status = 'ready'`,
			).bind(d.song.id),
		);
	}
	const newest = others.every((o) => o.created_at <= v.created_at);
	if (!song?.current_version_id || (d.wasCurrent && newest)) stmts.push(DB.prepare("UPDATE tracks SET current_version_id = ? WHERE id = ?").bind(v.id, d.song.id));
	stmts.push(
		...insertRows(DB, "notes", (d.notes ?? []).map((n) => ({ ...n, track_id: d.song.id }))),
		DB.prepare("UPDATE notes SET version_id = ?1 WHERE version_id IS NULL AND track_id = ?2 AND id IN (SELECT value FROM json_each(?3))").bind(
			v.id,
			d.song.id,
			JSON.stringify(d.noteIds ?? []),
		),
		done,
	);
	await DB.batch(stmts);
	return d.song.id;
}

/** Audio and covers an entry holds on to. */
function keysOf(row: Pick<TrashRow, "kind" | "data">): (string | null)[] {
	if (row.kind === "version") return [(JSON.parse(row.data) as VersionData).version.r2_key];
	const d = JSON.parse(row.data) as TrackData;
	return [...d.versions.map((v) => v.r2_key), ...d.tracks.map((t) => t.cover_key)];
}

/** Deletes for good: one entry, everything, or (`expired`) what's been here long enough. */
export async function purge(env: Env, userId: string, what: { id: string } | "all" | "expired"): Promise<void> {
	const before = what === "expired" ? Date.now() - TRASH_DAYS * 24 * 3600_000 : Number.MAX_SAFE_INTEGER;
	// The entry goes first: something still listed must always be restorable.
	const { results } = await env.DB.prepare("DELETE FROM trash WHERE user_id = ?1 AND deleted_at < ?2 AND (?3 IS NULL OR id = ?3) RETURNING kind, data")
		.bind(userId, before, typeof what === "object" ? what.id : null)
		.all<Pick<TrashRow, "kind" | "data">>();
	await deleteObjects(env.BUCKET, results.flatMap(keysOf));
}

export async function listTrash(ctx: Ctx, userId: string): Promise<TrashItem[]> {
	const { results } = await ctx.env.DB.prepare("SELECT * FROM trash WHERE user_id = ? ORDER BY deleted_at DESC").bind(userId).all<TrashRow>();
	return Promise.all(
		results.map(async (r) => {
			const d = JSON.parse(r.data) as TrackData & VersionData;
			const song = r.kind === "track" ? d.tracks[0]! : null;
			const cover = song?.cover_key;
			return {
				id: r.id,
				kind: r.kind,
				title: r.title,
				coverUrl: cover ? await signMediaUrl(ctx.origin, ctx.env.MEDIA_SECRET, cover) : null,
				versionNumber: song ? null : d.version.version_number,
				label: song ? null : (d.version.label ?? null),
				filename: song ? null : d.version.filename,
				versionCount: song ? d.versions.filter((v) => v.track_id === song.id).length : 1,
				stemCount: song ? d.tracks.length - 1 : 0,
				sizeBytes: r.size_bytes,
				deletedAt: r.deleted_at,
			} satisfies TrashItem;
		}),
	);
}
