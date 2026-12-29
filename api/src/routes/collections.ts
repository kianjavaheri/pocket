import type { Context } from "hono";
import { type Note, type NoteKind } from "../../../shared/types.ts";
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

/** The ids without repeats, once it's sure they're all this user's. (One JSON value: D1 takes at most 100 bound ones.) */
async function ownedIds(c: Context<AppEnv>, trackIds: string[]): Promise<string[]> {
	const ids = [...new Set(trackIds)];
	if (!ids.length) return ids;
	const owned = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))")
		.bind(c.get("userId"), JSON.stringify(ids))
		.first<{ n: number }>();
	if (owned?.n !== ids.length) fail(400, "bad_tracks", "Unknown track.");
	return ids;
}

async function setPackTracks(c: Context<AppEnv>, packId: string, ids: string[]) {
	const { DB } = c.env;
	await DB.batch([
		DB.prepare("DELETE FROM pack_tracks WHERE pack_id = ?").bind(packId),
		...ids.map((tid, i) => DB.prepare("INSERT INTO pack_tracks (pack_id, track_id, position) VALUES (?, ?, ?)").bind(packId, tid, i)),
		DB.prepare("UPDATE packs SET updated_at = ? WHERE id = ?").bind(now(), packId),
	]);
}

const trackIds = z.array(z.string()).max(500);

packs.post("/", async (c) => {
	const input = await body(
		c,
		z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(500).optional(), trackIds: trackIds.optional() }),
	);
	const ids = await ownedIds(c, input.trackIds ?? []);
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
	const input = await body(
		c,
		z.object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).optional(), trackIds: trackIds.optional() }),
	);
	const ids = input.trackIds && (await ownedIds(c, input.trackIds));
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
	]);
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [p.cover_key]));
	return c.body(null, 204);
});

packs.put("/:id/cover", async (c) => {
	const p = await ownedPack(c, c.req.param("id"));
	await putCover(c, "packs", p.id, p.cover_key);
	return c.json(await packJson(c, p.id));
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
	createdAt: n.created_at,
});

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
		created_at: Math.min(now(), input.createdAt ?? now()),
	};
	await c.env.DB.prepare(
		"INSERT INTO notes (id, track_id, version_id, user_id, kind, at_ms, end_ms, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(row.id, row.track_id, row.version_id, c.get("userId"), row.kind, row.at_ms, row.end_ms, row.body, row.created_at)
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
	return c.json(toNote(next));
});

notes.delete("/:id", async (c) => {
	await c.env.DB.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("userId")).run();
	return c.body(null, 204);
});
