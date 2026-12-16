import type { Context } from "hono";
import { AUDIO_EXTENSIONS, titleFromFilename, titleKey } from "../../../shared/types.ts";
import type { CreateUploadResponse } from "../../../shared/types.ts";
import { type AppEnv, createRouter, fail, newId, now, originOf } from "../context.ts";
import { randomToken } from "../lib/crypto.ts";
import { type TrackRow, type VersionRow, deleteObjects, loadLibrary, loadTracks, toVersion } from "../lib/library.ts";
import { body, z } from "../lib/validate.ts";

// R2 multipart: every part except the last must be the same size (min 5 MiB).
const PART_SIZE = 16 * 1024 * 1024;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const MAX_COVER_BYTES = 10 * 1024 * 1024;

const ctxOf = (c: Context<AppEnv>) => ({ env: c.env, origin: originOf(c.req.raw) });

async function ownedTrack(c: Context<AppEnv>, id: string): Promise<TrackRow> {
	const t = await c.env.DB.prepare("SELECT * FROM tracks WHERE id = ? AND user_id = ?").bind(id, c.get("userId")).first<TrackRow>();
	if (!t) fail(404, "not_found", "Track not found.");
	return t;
}

async function ownedVersion(c: Context<AppEnv>, id: string): Promise<VersionRow> {
	const v = await c.env.DB.prepare("SELECT * FROM track_versions WHERE id = ? AND user_id = ?")
		.bind(id, c.get("userId"))
		.first<VersionRow>();
	if (!v) fail(404, "not_found", "Version not found.");
	return v;
}

async function trackJson(c: Context<AppEnv>, id: string) {
	const [track] = await loadTracks(ctxOf(c), c.get("userId"), id);
	if (!track) fail(404, "not_found", "Track not found.");
	return track;
}

/** Remove a track entirely (rows cascade; R2 objects deleted explicitly). */
async function deleteTrack(c: Context<AppEnv>, t: TrackRow) {
	const { results } = await c.env.DB.prepare("SELECT r2_key, r2_upload_id, status FROM track_versions WHERE track_id = ?")
		.bind(t.id)
		.all<Pick<VersionRow, "r2_key" | "r2_upload_id" | "status">>();
	for (const v of results) {
		if (v.status === "uploading" && v.r2_upload_id) {
			await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).abort().catch(() => {});
		}
	}
	await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM shares WHERE kind = 'track' AND target_id = ?").bind(t.id),
		c.env.DB.prepare("DELETE FROM tracks WHERE id = ?").bind(t.id),
	]);
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [...results.map((v) => v.r2_key), t.cover_key]));
}

const peaks = z.array(z.number().min(0).max(1)).max(2000).nullable().optional();
const durationMs = z.number().int().min(0).max(24 * 3600_000).nullable().optional();

// ---------------------------------------------------------------- uploads

export const uploads = createRouter();

uploads.post("/", async (c) => {
	const input = await body(
		c,
		z.object({
			filename: z.string().trim().min(1).max(255),
			sizeBytes: z.number().int().positive().max(MAX_AUDIO_BYTES),
			mime: z.string().max(100),
			title: z.string().trim().min(1).max(200).optional(),
			trackId: z.string().optional(),
			forceNewTrack: z.boolean().optional(),
		}),
	);
	const ext = input.filename.split(".").pop()?.toLowerCase() ?? "";
	if (!(AUDIO_EXTENSIONS as readonly string[]).includes(ext)) {
		fail(400, "unsupported_type", `Unsupported file type .${ext}. Use ${AUDIO_EXTENSIONS.join(", ")}.`);
	}
	const userId = c.get("userId");
	const { DB, BUCKET } = c.env;
	const title = input.title ?? titleFromFilename(input.filename);
	const key = titleKey(title);
	const t = now();

	let track: TrackRow | null = null;
	if (input.trackId) track = await ownedTrack(c, input.trackId);
	else if (!input.forceNewTrack) {
		track = await DB.prepare("SELECT * FROM tracks WHERE user_id = ? AND title_key = ? ORDER BY updated_at DESC LIMIT 1")
			.bind(userId, key)
			.first<TrackRow>();
	}
	const isNewTrack = !track;
	if (!track) {
		track = { id: newId(), user_id: userId, title, title_key: key, current_version_id: null, cover_key: null, created_at: t, updated_at: t };
		await DB.prepare("INSERT INTO tracks (id, user_id, title, title_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
			.bind(track.id, userId, track.title, track.title_key, t, t)
			.run();
	}

	const max = await DB.prepare("SELECT COALESCE(MAX(version_number), 0) AS n FROM track_versions WHERE track_id = ?")
		.bind(track.id)
		.first<{ n: number }>();
	const versionId = newId();
	const versionNumber = (max?.n ?? 0) + 1;
	const r2Key = `u/${userId}/a/${track.id}/${versionId}.${ext}`;
	const mime = input.mime.startsWith("audio/") ? input.mime : `audio/${ext === "mp3" ? "mpeg" : ext}`;
	const mpu = await BUCKET.createMultipartUpload(r2Key, {
		httpMetadata: { contentType: mime },
		customMetadata: { filename: input.filename },
	});
	await DB.prepare(
		`INSERT INTO track_versions (id, track_id, user_id, version_number, r2_key, r2_upload_id, filename, mime, size_bytes, status, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?)`,
	)
		.bind(versionId, track.id, userId, versionNumber, r2Key, mpu.uploadId, input.filename, mime, input.sizeBytes, t)
		.run();

	return c.json(
		{
			trackId: track.id,
			versionId,
			versionNumber,
			partSize: PART_SIZE,
			partCount: Math.max(1, Math.ceil(input.sizeBytes / PART_SIZE)),
			isNewTrack,
		} satisfies CreateUploadResponse,
		201,
	);
});

uploads.put("/:versionId/parts/:partNumber", async (c) => {
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.status !== "uploading" || !v.r2_upload_id) fail(409, "not_uploading", "This upload is already finished.");
	const partNumber = Number(c.req.param("partNumber"));
	if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) fail(400, "bad_part", "Invalid part number.");
	const len = Number(c.req.header("content-length") ?? 0);
	if (!c.req.raw.body || !len) fail(400, "empty_part", "Part body is required (with Content-Length).");
	if (len > PART_SIZE) fail(413, "part_too_large", `Parts must be at most ${PART_SIZE} bytes.`);
	const part = await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).uploadPart(partNumber, c.req.raw.body);
	return c.json({ partNumber: part.partNumber, etag: part.etag });
});

uploads.post("/:versionId/complete", async (c) => {
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.status !== "uploading" || !v.r2_upload_id) fail(409, "not_uploading", "This upload is already finished.");
	const input = await body(
		c,
		z.object({
			parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string() })).min(1).max(10_000),
			durationMs,
			peaks,
		}),
	);
	const parts = [...input.parts].sort((a, b) => a.partNumber - b.partNumber);
	try {
		await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).complete(parts);
	} catch (e) {
		fail(400, "complete_failed", `Could not finish upload: ${(e as Error).message}`);
	}
	const head = await c.env.BUCKET.head(v.r2_key);
	const t = now();
	await c.env.DB.batch([
		c.env.DB.prepare(
			"UPDATE track_versions SET status = 'ready', r2_upload_id = NULL, size_bytes = ?, duration_ms = ?, peaks = ? WHERE id = ?",
		).bind(head?.size ?? v.size_bytes, input.durationMs ?? null, input.peaks ? JSON.stringify(input.peaks) : null, v.id),
		c.env.DB.prepare("UPDATE tracks SET current_version_id = ?, updated_at = ? WHERE id = ?").bind(v.id, t, v.track_id),
	]);
	return c.json(await trackJson(c, v.track_id));
});

uploads.delete("/:versionId", async (c) => {
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.status !== "uploading") fail(409, "not_uploading", "Only in-progress uploads can be cancelled.");
	if (v.r2_upload_id) await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).abort().catch(() => {});
	await c.env.DB.prepare("DELETE FROM track_versions WHERE id = ?").bind(v.id).run();
	// A brand-new track whose first upload was cancelled has nothing to show; remove it.
	await c.env.DB.prepare(
		"DELETE FROM tracks WHERE id = ? AND current_version_id IS NULL AND NOT EXISTS (SELECT 1 FROM track_versions WHERE track_id = ?)",
	)
		.bind(v.track_id, v.track_id)
		.run();
	return c.body(null, 204);
});

// ---------------------------------------------------------------- library + tracks

export const library = createRouter();
library.get("/", async (c) => c.json(await loadLibrary(ctxOf(c), c.get("userId"))));

export const tracks = createRouter();

tracks.get("/:id", async (c) => c.json(await trackJson(c, c.req.param("id"))));

tracks.patch("/:id", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const input = await body(c, z.object({ title: z.string().trim().min(1).max(200).optional(), tagIds: z.array(z.string()).max(50).optional() }));
	const { DB } = c.env;
	const stmts: D1PreparedStatement[] = [];
	if (input.title !== undefined) {
		stmts.push(DB.prepare("UPDATE tracks SET title = ?, title_key = ? WHERE id = ?").bind(input.title, titleKey(input.title), t.id));
	}
	if (input.tagIds) {
		const ids = [...new Set(input.tagIds)];
		if (ids.length) {
			const owned = await DB.prepare(`SELECT COUNT(*) AS n FROM tags WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`)
				.bind(c.get("userId"), ...ids)
				.first<{ n: number }>();
			if (owned?.n !== ids.length) fail(400, "bad_tags", "Unknown tag.");
		}
		stmts.push(DB.prepare("DELETE FROM track_tags WHERE track_id = ?").bind(t.id));
		for (const id of ids) stmts.push(DB.prepare("INSERT INTO track_tags (track_id, tag_id) VALUES (?, ?)").bind(t.id, id));
	}
	stmts.push(DB.prepare("UPDATE tracks SET updated_at = ? WHERE id = ?").bind(now(), t.id));
	await DB.batch(stmts);
	return c.json(await trackJson(c, t.id));
});

tracks.delete("/:id", async (c) => {
	await deleteTrack(c, await ownedTrack(c, c.req.param("id")));
	return c.body(null, 204);
});

tracks.get("/:id/versions", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const { results } = await c.env.DB.prepare("SELECT * FROM track_versions WHERE track_id = ? AND status = 'ready' ORDER BY version_number DESC")
		.bind(t.id)
		.all<VersionRow>();
	const ctx = ctxOf(c);
	return c.json(await Promise.all(results.map((v) => toVersion(ctx, v))));
});

/** Backfill waveform/duration (e.g. computed later by a client that could decode the file). */
tracks.patch("/:id/versions/:versionId", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.track_id !== t.id) fail(404, "not_found", "Version not found.");
	const input = await body(c, z.object({ durationMs, peaks }));
	await c.env.DB.prepare("UPDATE track_versions SET duration_ms = COALESCE(?, duration_ms), peaks = COALESCE(?, peaks) WHERE id = ?")
		.bind(input.durationMs ?? null, input.peaks ? JSON.stringify(input.peaks) : null, v.id)
		.run();
	return c.json(await toVersion(ctxOf(c), (await ownedVersion(c, v.id))));
});

tracks.post("/:id/current", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const { versionId } = await body(c, z.object({ versionId: z.string() }));
	const v = await ownedVersion(c, versionId);
	if (v.track_id !== t.id || v.status !== "ready") fail(400, "bad_version", "That version can't be made current.");
	await c.env.DB.prepare("UPDATE tracks SET current_version_id = ?, updated_at = ? WHERE id = ?").bind(v.id, now(), t.id).run();
	return c.json(await trackJson(c, t.id));
});

tracks.delete("/:id/versions/:versionId", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.track_id !== t.id) fail(404, "not_found", "Version not found.");
	const { DB } = c.env;
	const next = await DB.prepare("SELECT id FROM track_versions WHERE track_id = ? AND id != ? AND status = 'ready' ORDER BY version_number DESC LIMIT 1")
		.bind(t.id, v.id)
		.first<{ id: string }>();
	if (!next) {
		await deleteTrack(c, t);
		return c.body(null, 204);
	}
	await DB.batch([
		DB.prepare("UPDATE notes SET version_id = NULL WHERE version_id = ?").bind(v.id),
		DB.prepare("DELETE FROM track_versions WHERE id = ?").bind(v.id),
		DB.prepare("UPDATE tracks SET current_version_id = CASE WHEN current_version_id = ? THEN ? ELSE current_version_id END, updated_at = ? WHERE id = ?")
			.bind(v.id, next.id, now(), t.id),
	]);
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [v.r2_key]));
	return c.json(await trackJson(c, t.id));
});

// ---------------------------------------------------------------- covers (tracks + packs)

export async function putCover(c: Context<AppEnv>, table: "tracks" | "packs", id: string, oldKey: string | null) {
	const type = c.req.header("content-type") ?? "";
	const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" } as Record<string, string>)[type];
	if (!ext) fail(400, "unsupported_type", "Cover must be a JPEG, PNG, WebP or HEIC image.");
	const len = Number(c.req.header("content-length") ?? 0);
	if (!len || !c.req.raw.body) fail(400, "empty", "Image body is required.");
	if (len > MAX_COVER_BYTES) fail(413, "too_large", "Cover images must be under 10 MB.");
	const key = `u/${c.get("userId")}/c/${id}-${randomToken(6)}.${ext}`;
	await c.env.BUCKET.put(key, c.req.raw.body, { httpMetadata: { contentType: type } });
	await c.env.DB.prepare(`UPDATE ${table} SET cover_key = ?, updated_at = ? WHERE id = ?`).bind(key, now(), id).run();
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [oldKey]));
}

tracks.put("/:id/cover", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	await putCover(c, "tracks", t.id, t.cover_key);
	return c.json(await trackJson(c, t.id));
});

tracks.delete("/:id/cover", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	await c.env.DB.prepare("UPDATE tracks SET cover_key = NULL, updated_at = ? WHERE id = ?").bind(now(), t.id).run();
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [t.cover_key]));
	return c.json(await trackJson(c, t.id));
});
