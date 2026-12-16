import type { Context } from "hono";
import type { Note } from "../../../shared/types.ts";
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
	await c.env.DB.prepare("UPDATE tags SET name = ?, color = ? WHERE id = ?").bind(next.name, next.color, tag.id).run();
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
	if (!p) fail(404, "not_found", "Pack not found.");
	return p;
}

async function packJson(c: Context<AppEnv>, id: string) {
	const [pack] = await loadPacks({ env: c.env, origin: originOf(c.req.raw) }, c.get("userId"), id);
	if (!pack) fail(404, "not_found", "Pack not found.");
	return pack;
}

async function setPackTracks(c: Context<AppEnv>, packId: string, trackIds: string[]) {
	const ids = [...new Set(trackIds)];
	const { DB } = c.env;
	if (ids.length) {
		const owned = await DB.prepare(`SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`)
			.bind(c.get("userId"), ...ids)
			.first<{ n: number }>();
		if (owned?.n !== ids.length) fail(400, "bad_tracks", "Unknown track.");
	}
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
	const id = newId();
	const t = now();
	await c.env.DB.prepare("INSERT INTO packs (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
		.bind(id, c.get("userId"), input.name, input.description ?? "", t, t)
		.run();
	if (input.trackIds?.length) await setPackTracks(c, id, input.trackIds);
	return c.json(await packJson(c, id), 201);
});

packs.patch("/:id", async (c) => {
	const p = await ownedPack(c, c.req.param("id"));
	const input = await body(
		c,
		z.object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).optional(), trackIds: trackIds.optional() }),
	);
	if (input.name !== undefined || input.description !== undefined) {
		await c.env.DB.prepare("UPDATE packs SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = ? WHERE id = ?")
			.bind(input.name ?? null, input.description ?? null, now(), p.id)
			.run();
	}
	if (input.trackIds) await setPackTracks(c, p.id, input.trackIds);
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

// ---------------------------------------------------------------- notes (timestamped comments)

export const notes = createRouter();

type NoteRow = { id: string; track_id: string; version_id: string | null; at_ms: number; body: string; created_at: number };
const toNote = (n: NoteRow): Note => ({ id: n.id, trackId: n.track_id, versionId: n.version_id, atMs: n.at_ms, body: n.body, createdAt: n.created_at });

notes.get("/", async (c) => {
	const trackId = c.req.query("trackId");
	if (!trackId) fail(400, "missing_track", "trackId is required.");
	const { results } = await c.env.DB.prepare("SELECT * FROM notes WHERE track_id = ? AND user_id = ? ORDER BY at_ms")
		.bind(trackId, c.get("userId"))
		.all<NoteRow>();
	return c.json(results.map(toNote));
});

notes.post("/", async (c) => {
	const input = await body(
		c,
		z.object({
			trackId: z.string(),
			versionId: z.string().nullable().optional(),
			atMs: z.number().int().min(0),
			body: z.string().trim().min(1).max(2000),
		}),
	);
	const owns = await c.env.DB.prepare("SELECT 1 FROM tracks WHERE id = ? AND user_id = ?").bind(input.trackId, c.get("userId")).first();
	if (!owns) fail(404, "not_found", "Track not found.");
	const row: NoteRow = { id: newId(), track_id: input.trackId, version_id: input.versionId ?? null, at_ms: input.atMs, body: input.body, created_at: now() };
	await c.env.DB.prepare("INSERT INTO notes (id, track_id, version_id, user_id, at_ms, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
		.bind(row.id, row.track_id, row.version_id, c.get("userId"), row.at_ms, row.body, row.created_at)
		.run();
	return c.json(toNote(row), 201);
});

notes.patch("/:id", async (c) => {
	const input = await body(c, z.object({ body: z.string().trim().min(1).max(2000).optional(), atMs: z.number().int().min(0).optional() }));
	const row = await c.env.DB.prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("userId")).first<NoteRow>();
	if (!row) fail(404, "not_found", "Note not found.");
	const next = { ...row, body: input.body ?? row.body, at_ms: input.atMs ?? row.at_ms };
	await c.env.DB.prepare("UPDATE notes SET body = ?, at_ms = ? WHERE id = ?").bind(next.body, next.at_ms, row.id).run();
	return c.json(toNote(next));
});

notes.delete("/:id", async (c) => {
	await c.env.DB.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("userId")).run();
	return c.body(null, 204);
});
