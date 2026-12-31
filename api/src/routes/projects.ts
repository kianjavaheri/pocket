import type { ProjectRef, ProjectSourceRef } from "../../../shared/types.ts";
import type { Context } from "hono";
import { type AppEnv, createRouter, fail, now, originOf } from "../context.ts";
import { checkRoom } from "../lib/limits.ts";
import { signMediaUrl } from "../lib/media.ts";
import { body, z } from "../lib/validate.ts";

/** The editor's projects. Each device keeps its own copy and compares `rev`. */
export const projects = createRouter();

/** D1 holds 2 MB per value. */
const MAX_DATA = 1_800_000;
const MAX_PROJECTS = 1000;
const PART_SIZE = 16 * 1024 * 1024;
const MAX_FILE = 4 * 1024 ** 3;
const DAY = 86_400_000;

const id = z.string().regex(/^[\w-]{1,64}$/);
interface FileRow {
	source_id: string;
	r2_key: string;
	r2_upload_id: string | null;
	size_bytes: number;
}

/** Which of these files aren't in the cloud: neither kept for a project nor the file of a song that's still there. */
async function missing(c: Context<AppEnv>, wanted: ProjectSourceRef[]): Promise<Set<string>> {
	const { DB } = c.env;
	const user = c.get("userId");
	const [files, versions] = await DB.batch<{ id: string }>([
		DB.prepare("SELECT source_id AS id FROM project_files WHERE user_id = ? AND r2_upload_id IS NULL AND source_id IN (SELECT value FROM json_each(?))").bind(user, JSON.stringify(wanted.map((s) => s.id))),
		DB.prepare("SELECT id FROM track_versions WHERE user_id = ? AND status = 'ready' AND id IN (SELECT value FROM json_each(?))").bind(user, JSON.stringify(wanted.flatMap((s) => s.version ?? []))),
	]);
	const there = new Set([...files!.results, ...versions!.results].map((r) => r.id));
	return new Set(wanted.filter((s) => !there.has(s.id) && !(s.version && there.has(s.version))).map((s) => s.id));
}

/** Deletes files no project uses any more. Ones that just came in are left: their project is on its way. */
async function sweep(env: Env, user: string, gone: string[] = []) {
	const { results } = await env.DB.prepare(
		`SELECT source_id, r2_key, r2_upload_id, size_bytes FROM project_files WHERE user_id = ?1
		   AND (created_at < ?2 OR source_id IN (SELECT value FROM json_each(?3)))
		   AND source_id NOT IN (SELECT json_extract(s.value, '$.id') FROM projects p, json_each(p.sources) s WHERE p.user_id = ?1)`,
	)
		.bind(user, now() - DAY, JSON.stringify(gone))
		.all<FileRow>();
	for (const f of results) await drop(env, f);
	if (results.length) await env.DB.prepare("DELETE FROM project_files WHERE user_id = ? AND r2_key IN (SELECT value FROM json_each(?))").bind(user, JSON.stringify(results.map((f) => f.r2_key))).run();
}
const drop = (env: Env, f: FileRow) => (f.r2_upload_id ? env.BUCKET.resumeMultipartUpload(f.r2_key, f.r2_upload_id).abort().catch(() => {}) : env.BUCKET.delete(f.r2_key));

projects.get("/", async (c) => {
	const user = c.get("userId");
	const { results } = await c.env.DB.prepare("SELECT id, rev, mark, sources FROM projects WHERE user_id = ?").bind(user).all<{ id: string; rev: number; mark: string; sources: string }>();
	const all = results.map((r) => ({ ...r, sources: JSON.parse(r.sources) as ProjectSourceRef[] }));
	const lost = await missing(c, all.flatMap((r) => r.sources));
	return c.json(all.map(({ sources, ...r }): ProjectRef => ({ ...r, missing: sources.filter((s) => lost.has(s.id)).map((s) => s.id) })));
});

projects.get("/:id", async (c) => {
	const row = await c.env.DB.prepare("SELECT rev, mark, data FROM projects WHERE user_id = ? AND id = ?").bind(c.get("userId"), c.req.param("id")).first<{ rev: number; mark: string; data: string }>();
	if (!row) fail(404, "not_found", "This project was deleted.");
	return c.json({ rev: row.rev, mark: row.mark, data: JSON.parse(row.data) as unknown });
});

projects.put("/:id", async (c) => {
	const input = await body(
		c,
		z.object({
			/** The one this was made from. 0: it's new. */
			base: z.number().int().min(0),
			mark: z.string().max(400),
			data: z.string().max(MAX_DATA),
			sources: z.array(z.object({ id, version: z.string().max(64).optional() })).max(1000),
		}),
	);
	const user = c.get("userId");
	const project = c.req.param("id");
	if (!id.safeParse(project).success) fail(400, "bad_id", "That isn't a project.");
	if (new TextEncoder().encode(input.data).length > MAX_DATA) fail(413, "too_large", "This project is too big to be on your other devices.");
	try {
		if (typeof JSON.parse(input.data) !== "object") throw 0;
	} catch {
		fail(400, "bad_data", "That isn't a project.");
	}
	const lost = await missing(c, input.sources);
	if (lost.size) return c.json({ error: "files_missing", message: "Some of its files aren't in the cloud yet.", missing: [...lost] }, 409);
	const { DB } = c.env;
	const was = await DB.prepare("SELECT sources FROM projects WHERE user_id = ? AND id = ?").bind(user, project).first<{ sources: string }>();
	if (!was) {
		const n = await DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE user_id = ?").bind(user).first<{ n: number }>();
		if ((n?.n ?? 0) >= MAX_PROJECTS) fail(403, "too_many", `You have ${MAX_PROJECTS} projects. Delete some you don't need.`);
	}
	// In one step: of two devices saving at once, only one goes on from the same state.
	const row = await DB.prepare(
		input.base
			? "UPDATE projects SET rev = rev + 1, mark = ?4, data = ?5, sources = ?6, updated_at = ?7 WHERE user_id = ?1 AND id = ?2 AND rev = ?3 RETURNING rev"
			: "INSERT INTO projects (user_id, id, rev, mark, data, sources, updated_at) VALUES (?1, ?2, ?3 + 1, ?4, ?5, ?6, ?7) ON CONFLICT DO NOTHING RETURNING rev",
	)
		.bind(user, project, input.base, input.mark, input.data, JSON.stringify(input.sources), now())
		.first<{ rev: number }>();
	if (!row) fail(409, "changed", "This project was changed on another device.");
	const kept = new Set(input.sources.map((s) => s.id));
	const gone = was ? (JSON.parse(was.sources) as ProjectSourceRef[]).map((s) => s.id).filter((s) => !kept.has(s)) : [];
	c.executionCtx.waitUntil(sweep(c.env, user, gone));
	return c.json({ rev: row.rev });
});

projects.delete("/:id", async (c) => {
	const user = c.get("userId");
	const row = await c.env.DB.prepare("DELETE FROM projects WHERE user_id = ? AND id = ? RETURNING sources").bind(user, c.req.param("id")).first<{ sources: string }>();
	if (row) await sweep(c.env, user, (JSON.parse(row.sources) as ProjectSourceRef[]).map((s) => s.id));
	return c.body(null, 204);
});

// ---------------------------------------------------------------- their files

const fileRow = async (c: Context<AppEnv>, source: string) => {
	const row = await c.env.DB.prepare("SELECT source_id, r2_key, r2_upload_id, size_bytes FROM project_files WHERE user_id = ? AND source_id = ?").bind(c.get("userId"), source).first<FileRow>();
	return row ?? fail(404, "not_found", "This file isn't in the cloud.");
};

export const projectFiles = createRouter();

projectFiles.post("/", async (c) => {
	const input = await body(c, z.object({ id, sizeBytes: z.number().int().positive().max(MAX_FILE) }));
	const { DB, BUCKET } = c.env;
	const user = c.get("userId");
	const was = await DB.prepare("SELECT source_id, r2_key, r2_upload_id, size_bytes FROM project_files WHERE user_id = ? AND source_id = ?").bind(user, input.id).first<FileRow>();
	if (was && !was.r2_upload_id) return c.json({ ready: true, partSize: PART_SIZE, partCount: 0 });
	// One that never finished makes room for this one.
	if (was) {
		await drop(c.env, was);
		await DB.prepare("DELETE FROM project_files WHERE user_id = ? AND r2_key = ?").bind(user, was.r2_key).run();
	}
	const room = await checkRoom(c, input.sizeBytes);
	const key = `u/${user}/p/${input.id}-${crypto.randomUUID().slice(0, 8)}`;
	const mpu = await BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: "application/octet-stream" } });
	try {
		await room.statement("INSERT OR REPLACE INTO project_files (user_id, source_id, r2_key, r2_upload_id, size_bytes, created_at)", input.id, key, mpu.uploadId, input.sizeBytes, now());
	} catch (e) {
		await mpu.abort().catch(() => {});
		throw e;
	}
	return c.json({ ready: false, partSize: PART_SIZE, partCount: Math.ceil(input.sizeBytes / PART_SIZE) }, 201);
});

projectFiles.put("/:id/parts/:n", async (c) => {
	const f = await fileRow(c, c.req.param("id"));
	if (!f.r2_upload_id) fail(409, "not_uploading", "This file is already there.");
	const n = Number(c.req.param("n"));
	if (!Number.isInteger(n) || n < 1 || n > Math.ceil(f.size_bytes / PART_SIZE)) fail(400, "bad_part", "Invalid part number.");
	const len = Number(c.req.header("content-length") ?? 0);
	if (!c.req.raw.body || !len) fail(400, "empty_part", "Part body is required (with Content-Length).");
	const most = Math.min(PART_SIZE, f.size_bytes - (n - 1) * PART_SIZE);
	if (len > most) fail(413, "part_too_large", `This part can be at most ${most} bytes.`);
	const part = await c.env.BUCKET.resumeMultipartUpload(f.r2_key, f.r2_upload_id).uploadPart(n, c.req.raw.body);
	return c.json({ partNumber: part.partNumber, etag: part.etag });
});

projectFiles.post("/:id/complete", async (c) => {
	const f = await fileRow(c, c.req.param("id"));
	if (!f.r2_upload_id) return c.body(null, 204);
	const input = await body(c, z.object({ parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string() })).min(1).max(1000) }));
	let size = 0;
	try {
		size = (await c.env.BUCKET.resumeMultipartUpload(f.r2_key, f.r2_upload_id).complete([...input.parts].sort((a, b) => a.partNumber - b.partNumber))).size;
	} catch (e) {
		fail(400, "complete_failed", `Could not finish upload: ${(e as Error).message}`);
	}
	if (size !== f.size_bytes) {
		await c.env.BUCKET.delete(f.r2_key);
		await c.env.DB.prepare("DELETE FROM project_files WHERE user_id = ? AND r2_key = ?").bind(c.get("userId"), f.r2_key).run();
		fail(400, "incomplete", "The file didn't arrive whole.");
	}
	await c.env.DB.prepare("UPDATE project_files SET r2_upload_id = NULL WHERE user_id = ? AND r2_key = ?").bind(c.get("userId"), f.r2_key).run();
	return c.body(null, 204);
});

projectFiles.get("/:id", async (c) => {
	const f = await fileRow(c, c.req.param("id"));
	if (f.r2_upload_id) fail(404, "not_found", "This file isn't in the cloud yet.");
	return c.json({ url: await signMediaUrl(originOf(c.req.raw), c.env.MEDIA_SECRET, f.r2_key) });
});
