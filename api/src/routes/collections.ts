import type { Context } from "hono";
import { type CommentNews, type Note, type NoteKind } from "../../../shared/types.ts";
import { type AppEnv, createRouter, fail, newId, now, originOf } from "../context.ts";
import { deleteObjects, loadPacks } from "../lib/library.ts";
import { body, z } from "../lib/validate.ts";
import { putCover } from "./tracks.ts";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be a hex value like #8b7cf6.");

// ---------------------------------------------------------------- tags

export const tags = createRouter();

tags.post("/", async (c) => {
	const input = await body(c, z.object({ name: z.string().trim().min(1).max(40), color }));
	const id = newId();
	try {
		await c.env.DB.prepare("INSERT INTO tags (id, user_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)")
			.bind(id, c.get("userId"), input.name, input.color, now())
			.run();
	} catch {
		fail(409, "tag_exists", "A tag with that name already exists.");
	}
	return c.json({ id, name: input.name, color: input.color }, 201);
});

tags.patch("/:id", async (c) => {
	const input = await body(c, z.object({ name: z.string().trim().min(1).max(40).optional(), color: color.optional() }));
	const tag = await c.env.DB.prepare("SELECT id, name, color FROM tags WHERE id = ? AND user_id = ?")
		.bind(c.req.param("id"), c.get("userId"))
		.first<{ id: string; name: string; color: string }>();
	if (!tag) fail(404, "not_found", "Tag not found.");
	const next = { ...tag, ...input };
	try {
		await c.env.DB.prepare("UPDATE tags SET name = ?, color = ? WHERE id = ?").bind(next.name, next.color, tag.id).run();
	} catch {
		fail(409, "tag_exists", "A tag with that name already exists.");
	}
	return c.json(next);
});

tags.delete("/:id", async (c) => {
	await c.env.DB.prepare("DELETE FROM tags WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("userId")).run();
	return c.body(null, 204);
});

// ---------------------------------------------------------------- packs

export const packs = createRouter();

type PackRow = { id: string; cover_key: string | null };

async function ownedPack(c: Context<AppEnv>, id: string): Promise<PackRow> {
	const p = await c.env.DB.prepare("SELECT id, cover_key FROM packs WHERE id = ? AND user_id = ?").bind(id, c.get("userId")).first<PackRow>();
	if (!p) fail(404, "not_found", "Collection not found.");
	return p;
}

async function packJson(c: Context<AppEnv>, id: string) {
	const [pack] = await loadPacks({ env: c.env, origin: originOf(c.req.raw) }, c.get("userId"), id);
	if (!pack) fail(404, "not_found", "Collection not found.");
	return pack;
}

/** Songs and stems that are only on a device have ids like this (app/src/lib/localLibrary.ts). */
const localId = z.string().regex(/^local-[a-z0-9]{4,60}$/);
const isAway = (id: string) => id.startsWith("local-");
const deviceSong = z.object({
	id: localId,
	title: z.string().trim().min(1).max(200),
	artist: z.string().trim().max(200).nullable(),
	durationMs: z.number().int().min(0).nullable(),
});
const device = { deviceId: z.string().min(1).max(60), deviceName: z.string().trim().min(1).max(60) };

/** What a device says about songs that are only there. */
const about = (DB: D1Database, userId: string, from: { deviceId: string; deviceName: string }, songs: z.infer<typeof deviceSong>[]) =>
	songs.map((s) =>
		DB.prepare(
			`INSERT INTO device_songs (user_id, id, title, artist, duration_ms, device_id, device_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
			 ON CONFLICT (user_id, id) DO UPDATE SET title = ?3, artist = ?4, duration_ms = ?5, device_id = ?6, device_name = ?7, hidden = 0`,
		).bind(userId, s.id, s.title, s.artist, s.durationMs, from.deviceId, from.deviceName),
	);

/** The ones that aren't in any collection (any more) are nobody else's business. */
const forgetUnused = (DB: D1Database, userId: string) =>
	DB.prepare(
		"DELETE FROM device_songs WHERE user_id = ?1 AND id NOT IN (SELECT pd.song_id FROM pack_device_songs pd JOIN packs p ON p.id = pd.pack_id WHERE p.user_id = ?1)",
	).bind(userId);

/** The ids without repeats, once it's sure they're all this user's. (One JSON value: D1 takes at most 100 bound ones.) */
async function ownedIds(c: Context<AppEnv>, trackIds: string[]): Promise<string[]> {
	const ids = [...new Set(trackIds)];
	const own = { cloud: ids.filter((id) => !isAway(id)), away: ids.filter(isAway) };
	for (const [table, some] of [["tracks", own.cloud], ["device_songs", own.away]] as const) {
		if (!some.length) continue;
		const owned = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`)
			.bind(c.get("userId"), JSON.stringify(some))
			.first<{ n: number }>();
		if (owned?.n !== some.length) fail(400, "bad_tracks", "Unknown track.");
	}
	return ids;
}

async function setPackTracks(c: Context<AppEnv>, packId: string, ids: string[]) {
	const { DB } = c.env;
	const list = JSON.stringify(ids);
	await DB.batch([
		DB.prepare("DELETE FROM pack_tracks WHERE pack_id = ?").bind(packId),
		DB.prepare("DELETE FROM pack_device_songs WHERE pack_id = ?1 AND song_id NOT IN (SELECT id FROM device_songs WHERE user_id = ?2 AND hidden = 1)").bind(packId, c.get("userId")),
		DB.prepare("INSERT INTO pack_tracks (pack_id, track_id, position) SELECT ?1, value, key FROM json_each(?2) WHERE value NOT LIKE 'local-%'").bind(packId, list),
		DB.prepare("INSERT OR REPLACE INTO pack_device_songs (pack_id, song_id, position) SELECT ?1, value, key FROM json_each(?2) WHERE value LIKE 'local-%'").bind(packId, list),
		DB.prepare("UPDATE packs SET updated_at = ? WHERE id = ?").bind(now(), packId),
		forgetUnused(DB, c.get("userId")),
	]);
}

const trackIds = z.array(z.string()).max(500);
/** `order`: everything in it. `trackIds` is from apps that only know the songs in the cloud. `songs`: about the ones only on this device. */
const contents = { trackIds: trackIds.optional(), order: trackIds.optional(), songs: z.object({ ...device, list: z.array(deviceSong).max(500) }).optional() };

async function contentsOf(c: Context<AppEnv>, input: { trackIds?: string[]; order?: string[]; songs?: { deviceId: string; deviceName: string; list: z.infer<typeof deviceSong>[] } }, packId?: string): Promise<string[] | undefined> {
	if (input.order) {
		const wanted = new Set(input.order);
		const told = (input.songs?.list ?? []).filter((s) => wanted.has(s.id));
		if (told.length) await c.env.DB.batch(about(c.env.DB, c.get("userId"), input.songs!, told));
		return ownedIds(c, input.order);
	}
	if (!input.trackIds) return undefined;
	const ids = await ownedIds(c, input.trackIds.filter((id) => !isAway(id)));
	// The ones it doesn't know about stay where they were.
	const before = packId ? ((await packJson(c, packId)).order ?? []) : [];
	before.forEach((id, i) => isAway(id) && ids.splice(Math.min(i, ids.length), 0, id));
	return ids;
}

packs.post("/", async (c) => {
	const input = await body(c, z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(500).optional(), ...contents }));
	const ids = (await contentsOf(c, input)) ?? [];
	const id = newId();
	const t = now();
	await c.env.DB.prepare("INSERT INTO packs (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
		.bind(id, c.get("userId"), input.name, input.description ?? "", t, t)
		.run();
	if (ids.length) await setPackTracks(c, id, ids);
	return c.json(await packJson(c, id), 201);
});

packs.patch("/:id", async (c) => {
	const p = await ownedPack(c, c.req.param("id"));
	const input = await body(c, z.object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).optional(), ...contents }));
	const ids = await contentsOf(c, input, p.id);
	if (input.name !== undefined || input.description !== undefined) {
		await c.env.DB.prepare("UPDATE packs SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = ? WHERE id = ?")
			.bind(input.name ?? null, input.description ?? null, now(), p.id)
			.run();
	}
	if (ids) await setPackTracks(c, p.id, ids);
	return c.json(await packJson(c, p.id));
});

packs.delete("/:id", async (c) => {
	const p = await ownedPack(c, c.req.param("id"));
	await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM shares WHERE kind = 'pack' AND target_id = ?").bind(p.id),
		c.env.DB.prepare("DELETE FROM packs WHERE id = ?").bind(p.id),
		forgetUnused(c.env.DB, c.get("userId")),
	]);
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [p.cover_key]));
	return c.body(null, 204);
});

packs.put("/:id/cover", async (c) => {
	const p = await ownedPack(c, c.req.param("id"));
	await putCover(c, "packs", p.id, p.cover_key);
	return c.json(await packJson(c, p.id));
});

packs.delete("/:id/cover", async (c) => {
	const p = await ownedPack(c, c.req.param("id"));
	await c.env.DB.prepare("UPDATE packs SET cover_key = NULL WHERE id = ?").bind(p.id).run();
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [p.cover_key]));
	return c.json(await packJson(c, p.id));
});

// ---------------------------------------------------------------- songs that are only on one device

export const deviceSongs = createRouter();

/** How the ones here are now: renamed, or deleted there (`hidden`). Only ones that are in a collection count. */
deviceSongs.put("/", async (c) => {
	const input = await body(c, z.object({ ...device, songs: z.array(deviceSong.extend({ hidden: z.boolean().optional() })).min(1).max(500) }));
	const { DB } = c.env;
	const userId = c.get("userId");
	await DB.batch(
		input.songs.map((s) =>
			DB.prepare("UPDATE device_songs SET title = ?, artist = ?, duration_ms = ?, device_name = ?, hidden = ? WHERE user_id = ? AND id = ? AND device_id = ?").bind(
				s.title,
				s.artist,
				s.durationMs,
				input.deviceName,
				s.hidden ? 1 : 0,
				userId,
				s.id,
				input.deviceId,
			),
		),
	);
	return c.body(null, 204);
});

/** A song moved to the cloud, onto a device, or into another one: the new one takes its places in the collections. */
deviceSongs.post("/replace", async (c) => {
	const input = await body(c, z.object({ from: z.string().max(80), to: z.string().max(80), song: deviceSong.extend(device).optional() }));
	const { DB } = c.env;
	const userId = c.get("userId");
	const { from, to, song } = input;
	if (from === to) fail(400, "bad_tracks", "That's the same song.");
	if (song && song.id !== to) fail(400, "bad_tracks", "Unknown track.");
	if (song) await DB.batch(about(DB, userId, song, [song]));
	await ownedIds(c, [to]);
	const [old, oldId] = isAway(from) ? ["pack_device_songs", "song_id"] : ["pack_tracks", "track_id"];
	const [next, nextId] = isAway(to) ? ["pack_device_songs", "song_id"] : ["pack_tracks", "track_id"];
	const mine = "pack_id IN (SELECT id FROM packs WHERE user_id = ?3)";
	await DB.batch([
		DB.prepare(`INSERT OR IGNORE INTO ${next} (pack_id, ${nextId}, position) SELECT pack_id, ?2, position FROM ${old} WHERE ${oldId} = ?1 AND ${mine}`).bind(from, to, userId),
		DB.prepare(`DELETE FROM ${old} WHERE ${oldId} = ?1 AND ?2 = ?2 AND ${mine}`).bind(from, to, userId),
		forgetUnused(DB, userId),
	]);
	return c.json({ packs: await loadPacks({ env: c.env, origin: originOf(c.req.raw) }, userId) });
});

// ---------------------------------------------------------------- notes (timestamped notes, some of them to-dos)

export const notes = createRouter();

export type NoteRow = {
	id: string;
	track_id: string;
	version_id: string | null;
	kind: NoteKind;
	at_ms: number;
	end_ms: number | null;
	body: string;
	done_at: number | null;
	done_version_id: string | null;
	author_name: string | null;
	parent_id?: string | null;
	general?: number;
	created_at: number;
};
export const toNote = (n: NoteRow): Note => ({
	id: n.id,
	trackId: n.track_id,
	versionId: n.version_id,
	kind: n.kind ?? "todo",
	atMs: n.at_ms,
	endMs: n.end_ms ?? null,
	body: n.body,
	doneAt: n.done_at ?? null,
	doneVersionId: n.done_version_id ?? null,
	authorName: n.author_name ?? null,
	parentId: n.parent_id ?? null,
	general: !!n.general,
	createdAt: n.created_at,
});

/** The comment that a thread started with, from any one in it. */
export async function threadOf(DB: D1Database, userId: string, id: string): Promise<(NoteRow & { share_token: string | null }) | null> {
	type Row = NoteRow & { share_token: string | null };
	const find = (x: string) => DB.prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?").bind(x, userId).first<Row>();
	const note = await find(id);
	return note?.parent_id ? find(note.parent_id) : note;
}

const DONE_KEEP_MS = 14 * 24 * 3600_000;

/** `?trackId=` for one track's notes, or `?kind=todo` for every open to-do (+ recently done) across the library. */
notes.get("/", async (c) => {
	const trackId = c.req.query("trackId");
	const userId = c.get("userId");
	if (trackId) {
		const { results } = await c.env.DB.prepare("SELECT * FROM notes WHERE track_id = ? AND user_id = ? ORDER BY at_ms")
			.bind(trackId, userId)
			.all<NoteRow>();
		return c.json(results.map(toNote));
	}
	if (c.req.query("kind") === "todo") {
		const { results } = await c.env.DB.prepare(
			"SELECT * FROM notes WHERE user_id = ? AND kind = 'todo' AND (done_at IS NULL OR done_at > ?) ORDER BY created_at DESC LIMIT 1000",
		)
			.bind(userId, now() - DONE_KEEP_MS)
			.all<NoteRow>();
		return c.json(results.map(toNote));
	}
	fail(400, "missing_filter", "trackId or kind=todo is required.");
});

/** What listeners wrote on shared links, newest first, and up to when the owner has seen them. */
notes.get("/comments", async (c) => {
	const userId = c.get("userId");
	const [list, seen, threads] = await c.env.DB.batch([
		c.env.DB.prepare("SELECT * FROM notes WHERE user_id = ? AND author_name IS NOT NULL ORDER BY created_at DESC LIMIT 100").bind(userId),
		c.env.DB.prepare("SELECT comments_seen_at AS at FROM users WHERE id = ?").bind(userId),
		c.env.DB.prepare(
			`WITH roots AS (SELECT COALESCE(parent_id, id) AS id FROM (SELECT id, parent_id FROM notes WHERE user_id = ?1 AND author_name IS NOT NULL ORDER BY created_at DESC LIMIT 100))
			 SELECT * FROM notes WHERE user_id = ?1 AND (id IN (SELECT id FROM roots) OR parent_id IN (SELECT id FROM roots)) ORDER BY created_at`,
		).bind(userId),
	]);
	return c.json({ items: (list!.results as NoteRow[]).map(toNote), threads: (threads!.results as NoteRow[]).map(toNote), seenAt: (seen!.results as { at: number }[])[0]?.at ?? 0 } satisfies CommentNews);
});
notes.post("/comments/seen", async (c) => {
	const { at } = await body(c, z.object({ at: z.number().int().min(0) }));
	await c.env.DB.prepare("UPDATE users SET comments_seen_at = MAX(comments_seen_at, ?) WHERE id = ?").bind(Math.min(at, now()), c.get("userId")).run();
	return c.body(null, 204);
});

const kind = z.enum(["todo", "comment"]);
const endMs = z.number().int().min(0).nullable().optional();

notes.post("/", async (c) => {
	const input = await body(
		c,
		z.object({
			/** Made by the app, so a note sent twice (the answer got lost, or it was written offline) is saved once. */
			id: z.uuid().optional(),
			createdAt: z.number().int().optional(),
			trackId: z.string(),
			versionId: z.string().nullable().optional(),
			atMs: z.number().int().min(0),
			endMs,
			kind: kind.optional(),
			body: z.string().trim().min(1).max(2000),
			/** The comment this answers. */
			parentId: z.string().nullable().optional(),
		}),
	);
	if (input.id) {
		const saved = await c.env.DB.prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?").bind(input.id, c.get("userId")).first<NoteRow>();
		if (saved) return c.json(toNote(saved), 200);
	}
	const owns = await c.env.DB.prepare("SELECT 1 FROM tracks WHERE id = ? AND user_id = ?").bind(input.trackId, c.get("userId")).first();
	if (!owns) fail(404, "not_found", "Track not found.");
	// The version may have been deleted on another device meanwhile; the note is still worth keeping, on the one there is now.
	const version = input.versionId
		? await c.env.DB.prepare("SELECT id FROM track_versions WHERE id = ? AND user_id = ?").bind(input.versionId, c.get("userId")).first<{ id: string }>()
		: null;
	const current = version ? null : await c.env.DB.prepare("SELECT current_version_id AS id FROM tracks WHERE id = ?").bind(input.trackId).first<{ id: string | null }>();
	const parent = input.parentId ? await threadOf(c.env.DB, c.get("userId"), input.parentId) : null;
	if (input.parentId && parent?.track_id !== input.trackId) fail(404, "not_found", "That comment was deleted.");
	const row: NoteRow = {
		id: input.id ?? newId(),
		track_id: input.trackId,
		version_id: version?.id ?? current?.id ?? null,
		kind: input.kind ?? "comment",
		at_ms: input.atMs,
		end_ms: input.endMs != null && input.endMs > input.atMs ? input.endMs : null,
		body: input.body,
		done_at: null,
		done_version_id: null,
		author_name: null,
		// It's about the same moment as what it answers.
		...(parent ? { parent_id: parent.id, version_id: parent.version_id, at_ms: parent.at_ms, end_ms: parent.end_ms, general: parent.general, kind: "comment" as const } : null),
		created_at: Math.min(now(), input.createdAt ?? now()),
	};
	await c.env.DB.prepare(
		"INSERT INTO notes (id, track_id, version_id, user_id, kind, at_ms, end_ms, body, parent_id, general, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(row.id, row.track_id, row.version_id, c.get("userId"), row.kind, row.at_ms, row.end_ms, row.body, row.parent_id ?? null, row.general ?? 0, row.created_at)
		.run();
	return c.json(toNote(row), 201);
});

notes.patch("/:id", async (c) => {
	const input = await body(
		c,
		z.object({
			/** Along to another version of the same song (one made from the one it was on). */
			versionId: z.string().optional(),
			body: z.string().trim().min(1).max(2000).optional(),
			atMs: z.number().int().min(0).optional(),
			endMs,
			kind: kind.optional(),
			done: z.boolean().optional(),
		}),
	);
	const row = await c.env.DB.prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("userId")).first<NoteRow>();
	if (!row) fail(404, "not_found", "Note not found.");
	const next: NoteRow = { ...row, body: input.body ?? row.body, at_ms: input.atMs ?? row.at_ms, kind: input.kind ?? row.kind };
	if (input.versionId && input.versionId !== row.version_id) {
		const v = await c.env.DB.prepare("SELECT id FROM track_versions WHERE id = ? AND track_id = ? AND user_id = ?").bind(input.versionId, row.track_id, c.get("userId")).first();
		if (!v) fail(400, "bad_version", "That isn't a version of this song.");
		next.version_id = input.versionId;
	}
	if (input.endMs !== undefined) next.end_ms = input.endMs;
	if (next.end_ms != null && next.end_ms <= next.at_ms) next.end_ms = null;
	if (input.done === true && !row.done_at) {
		const t = await c.env.DB.prepare("SELECT current_version_id FROM tracks WHERE id = ?").bind(row.track_id).first<{ current_version_id: string | null }>();
		next.done_at = now();
		next.done_version_id = t?.current_version_id ?? null;
	} else if (input.done === false) {
		next.done_at = null;
		next.done_version_id = null;
	}
	await c.env.DB.prepare("UPDATE notes SET body = ?, at_ms = ?, end_ms = ?, kind = ?, done_at = ?, done_version_id = ?, version_id = ? WHERE id = ?")
		.bind(next.body, next.at_ms, next.end_ms, next.kind, next.done_at, next.done_version_id, next.version_id, row.id)
		.run();
	// The answers stay with it.
	if (next.at_ms !== row.at_ms || next.end_ms !== row.end_ms || next.version_id !== row.version_id) {
		await c.env.DB.prepare("UPDATE notes SET at_ms = ?, end_ms = ?, version_id = ? WHERE parent_id = ?").bind(next.at_ms, next.end_ms, next.version_id, row.id).run();
	}
	return c.json(toNote(next));
});

notes.delete("/:id", async (c) => {
	await c.env.DB.prepare("DELETE FROM notes WHERE (id = ?1 OR parent_id = ?1) AND user_id = ?2").bind(c.req.param("id"), c.get("userId")).run();
	return c.body(null, 204);
});
