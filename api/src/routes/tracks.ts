import type { Context } from "hono";
import { AUDIO_EXTENSIONS, autoStatus, MAX_VERSION_LABEL, MAX_VERSION_NAME, stripAudioExt, titleFromFilename, titleKey, VERSION_FLARES } from "../../../shared/types.ts";
import type { BarInfo, CompleteUploadResponse, CreateUploadResponse, SplitVersionResponse, UploadCheckResponse } from "../../../shared/types.ts";
import { carryBars, MAX_MARKER_NAME, MAX_MARKERS, measuredBpm, roundBpm, sameLength, tidyMarkers } from "../../../shared/bars.ts";
import { type AppEnv, createRouter, fail, newId, now, originOf } from "../context.ts";
import { randomToken } from "../lib/crypto.ts";
import { type TrackRow, type VersionRow, deleteObjects, loadLibrary, loadTracks, notesOfRow, toVersion } from "../lib/library.ts";
import { fileAsStem, makeOwnSong, mergeAsVersion, regroup, splitVersion, titleTempoKey } from "../lib/stems.ts";
import { purge, trashTrack, trashVersion } from "../lib/trash.ts";
import { checkRoom } from "../lib/limits.ts";
import { body, z } from "../lib/validate.ts";

// R2 multipart: every part except the last must be the same size (min 5 MiB).
const PART_SIZE = 16 * 1024 * 1024;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB
const MAX_COVER_BYTES = 10 * 1024 * 1024;

/** Artist, album, genre: short free text. "" clears it, like null. */
const details = z.string().trim().max(200).nullable().optional();

/** One line of text; empty clears it. */
const oneLine = (max: number) =>
	z
		.string()
		.max(max * 4)
		.transform((s) => s.replace(/\s+/g, " ").trim().slice(0, max) || null)
		.nullable()
		.optional();

const ctxOf = (c: Context<AppEnv>) => ({ env: c.env, origin: originOf(c.req.raw), noStatus: !!c.req.header("x-pocket-knows")?.includes("no-status") });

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

/**
 * Remove a track and its stems. They go to Recently deleted, audio and all; with `forever` (or when no
 * upload in it ever finished) they're gone at once, R2 objects included.
 */
async function deleteTrack(c: Context<AppEnv>, t: TrackRow, forever = false) {
	const keep = forever ? null : await trashTrack(c.env.DB, t);
	const { results } = await c.env.DB.prepare(
		"SELECT r2_key, r2_upload_id, status FROM track_versions WHERE track_id = ?1 OR track_id IN (SELECT id FROM tracks WHERE parent_id = ?1)",
	)
		.bind(t.id)
		.all<Pick<VersionRow, "r2_key" | "r2_upload_id" | "status">>();
	const stemCovers = await c.env.DB.prepare("SELECT cover_key FROM tracks WHERE parent_id = ? AND cover_key IS NOT NULL").bind(t.id).all<{ cover_key: string }>();
	for (const v of results) {
		if (v.status === "uploading" && v.r2_upload_id) {
			await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).abort().catch(() => {});
		}
	}
	await c.env.DB.batch([
		...(keep ? [keep] : []),
		c.env.DB.prepare("DELETE FROM shares WHERE kind = 'track' AND (target_id = ?1 OR target_id IN (SELECT id FROM tracks WHERE parent_id = ?1))").bind(t.id),
		c.env.DB.prepare("UPDATE tracks SET suggested_parent_id = NULL WHERE suggested_parent_id = ?").bind(t.id),
		c.env.DB.prepare("DELETE FROM tracks WHERE parent_id = ?").bind(t.id),
		c.env.DB.prepare("DELETE FROM tracks WHERE id = ?").bind(t.id),
	]);
	if (!keep) {
		c.executionCtx.waitUntil(
			deleteObjects(c.env.BUCKET, [...results.map((v) => v.r2_key), t.cover_key, ...stemCovers.results.map((r) => r.cover_key)]),
		);
	}
}

const peaks = z.array(z.number().min(0).max(1)).max(2000).nullable().optional();
const durationMs = z.number().int().min(0).max(24 * 3600_000).nullable().optional();
const bpm = z.number().min(20).max(400).nullable().optional();
const musicalKey = z.string().trim().max(24).nullable().optional();
const analysis = z
	.object({
		bpm,
		key: musicalKey,
		lufs: z.number().min(-120).max(30).nullable().optional(),
		peakDb: z.number().min(-200).max(30).nullable().optional(),
		sampleRate: z.number().int().min(1000).max(1_000_000).nullable().optional(),
		channels: z.number().int().min(1).max(64).nullable().optional(),
	})
	.nullable()
	.optional();
const DAY_MS = 24 * 3600_000;
const bars = z
	.object({
		bpm: z.number().min(10).max(999).nullable(),
		beats: z.number().min(0.25).max(64),
		startMs: z.number().min(-DAY_MS).max(DAY_MS).nullable(),
		markers: z
			.array(z.object({ atMs: z.number().min(0).max(DAY_MS), name: z.string().trim().max(MAX_MARKER_NAME * 2) }))
			.max(MAX_MARKERS)
			.transform(tidyMarkers),
		manual: z.boolean().optional(),
	})
	.nullable()
	.optional();
type Analysis = z.infer<typeof analysis>;

/** Save measured audio facts. Tempo/key the owner typed in are never overwritten, and a tempo written in the file beats a detected one. */
function analysisUpdate(DB: D1Database, versionId: string, a: NonNullable<Analysis>) {
	return DB.prepare(
		`UPDATE track_versions SET
		   bpm = CASE WHEN bpm_manual = 1 THEN bpm ELSE COALESCE(json_extract(bars, '$.bpm'), ?) END,
		   musical_key = CASE WHEN key_manual = 1 THEN musical_key ELSE ? END,
		   lufs = ?, peak_db = ?, sample_rate = COALESCE(?, sample_rate), channels = COALESCE(?, channels), analyzed_at = ?
		 WHERE id = ?`,
	).bind(measuredBpm(a.bpm), a.key ?? null, a.lufs ?? null, a.peakDb ?? null, a.sampleRate ?? null, a.channels ?? null, now(), versionId);
}

/** Save where the bars are, and the tempo that comes with them. */
const barsUpdate = (DB: D1Database, versionId: string, b: BarInfo) =>
	DB.prepare("UPDATE track_versions SET bars = ?1, bpm = CASE WHEN bpm_manual = 1 THEN bpm ELSE COALESCE(?2, bpm) END WHERE id = ?3").bind(JSON.stringify(b), b.bpm, versionId);

/** Old title normalization (before render words/dates were stripped); existing rows still use it. */
function legacyTitleKey(title: string): string {
	return stripAudioExt(title.toLowerCase())
		.replace(/[\s_-]*\(\d+\)$/, "")
		.replace(/[\s_-]+v(er(sion)?)?[\s_-]*\d+$/, "")
		.replace(/[\s_-]+/g, " ")
		.trim();
}

/**
 * Keep an auto-managed status in step with the song's length and versions. A track marked Done that gets a
 * new version is clearly being worked on again, so it moves to Refining.
 */
export async function refreshStatus(DB: D1Database, trackId: string, newVersion: boolean) {
	const row = await DB.prepare(
		`SELECT status, status_auto, no_status, (SELECT COUNT(*) FROM track_versions WHERE track_id = ?1 AND status = 'ready') AS n,
		   (SELECT duration_ms FROM track_versions WHERE id = tracks.current_version_id) AS ms FROM tracks WHERE id = ?1`,
	)
		.bind(trackId)
		.first<{ status: string; status_auto: number; no_status: number; n: number; ms: number | null }>();
	if (!row || row.no_status) return;
	const next = row.status_auto ? autoStatus(row.n, row.ms) : newVersion && row.status === "done" ? "refining" : row.status;
	if (next !== row.status) await DB.prepare("UPDATE tracks SET status = ? WHERE id = ?").bind(next, trackId).run();
}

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
			exportedAt: z.number().int().optional(),
			madeFor: z.string().max(64).optional(),
		}),
	);
	const ext = input.filename.split(".").pop()?.toLowerCase() ?? "";
	if (!(AUDIO_EXTENSIONS as readonly string[]).includes(ext)) {
		fail(400, "unsupported_type", `Unsupported file type .${ext}. Use ${AUDIO_EXTENSIONS.join(", ")}.`);
	}
	const userId = c.get("userId");
	const { DB, BUCKET } = c.env;
	// The same file again, and the first try is long quiet (Pocket was closed halfway): that one makes room.
	const { results: old } = await DB.prepare("SELECT id, r2_key, r2_upload_id FROM track_versions WHERE user_id = ? AND status = 'uploading' AND filename = ? AND size_bytes = ? AND started_at < ?")
		.bind(userId, input.filename, input.sizeBytes, now() - 10 * 60_000)
		.all<Pick<VersionRow, "id" | "r2_key" | "r2_upload_id">>();
	for (const v of old) {
		if (v.r2_upload_id) await BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).abort().catch(() => {});
		await DB.prepare("DELETE FROM track_versions WHERE id = ? AND status = 'uploading'").bind(v.id).run();
	}
	const room = await checkRoom(c, input.sizeBytes);
	const title = input.title ?? titleFromFilename(input.filename);
	const key = titleKey(title);
	// Back-catalog imports carry the render date; everything else is "now".
	// (A date before 2000 is a file that lost its date, not an old render.)
	const t = input.exportedAt && input.exportedAt >= 946_684_800_000 ? Math.min(now(), input.exportedAt) : now();

	let track: TrackRow | null = null;
	if (input.trackId) track = await ownedTrack(c, input.trackId);
	else if (!input.forceNewTrack) {
		track = await DB.prepare("SELECT * FROM tracks WHERE user_id = ? AND parent_id IS NULL AND title_key IN (?, ?) ORDER BY updated_at DESC LIMIT 1")
			.bind(userId, key, legacyTitleKey(title))
			.first<TrackRow>();
		// Move matched rows onto the current normalization. The title itself is the owner's: never touched here.
		if (track) {
			if (track.title_key !== key) {
				await DB.prepare("UPDATE tracks SET title_key = ? WHERE id = ?").bind(key, track.id).run();
				track.title_key = key;
			}
		} else {
			// A renamed container ("2gether" holding "instru" and "instru vocals") still catches new
			// exports named like any of its versions. Its own name stays as the owner set it.
			const { results } = await DB.prepare(
				"SELECT v.track_id, v.filename FROM track_versions v JOIN tracks t ON t.id = v.track_id WHERE t.user_id = ? AND t.parent_id IS NULL ORDER BY v.created_at DESC",
			)
				.bind(userId)
				.all<{ track_id: string; filename: string }>();
			const hit = results.find((v) => titleKey(titleFromFilename(v.filename)) === key);
			if (hit) track = await DB.prepare("SELECT * FROM tracks WHERE id = ?").bind(hit.track_id).first<TrackRow>();
		}
	}
	// (One left behind by an upload that never finished has nothing in it yet.)
	const isNewTrack = !track?.current_version_id;
	if (!track) {
		track = { id: newId(), user_id: userId, title, title_key: key, current_version_id: null, cover_key: null, notes: "", status: "idea", status_auto: 1, parent_id: null, suggested_parent_id: null, stem_lock: input.forceNewTrack ? 1 : 0, created_at: t, updated_at: t };
		// "Upload as a new track" means the owner knows it's its own song: never file it as a stem.
		await DB.prepare("INSERT INTO tracks (id, user_id, title, title_key, stem_lock, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
			.bind(track.id, userId, track.title, track.title_key, input.forceNewTrack ? 1 : 0, t, t)
			.run();
	}

	// A guess: the real number is given when the upload finishes, so ones that never do leave no gap.
	const max = await DB.prepare("SELECT COALESCE(MAX(version_number), 0) AS n FROM track_versions WHERE track_id = ? AND status = 'ready'")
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
	try {
		await room.statement(
			"INSERT INTO track_versions (user_id, id, track_id, version_number, r2_key, r2_upload_id, filename, mime, size_bytes, status, made_for, created_at, started_at)",
			versionId, track.id, versionNumber, r2Key, mpu.uploadId, input.filename, mime, input.sizeBytes, "uploading", input.madeFor ?? null, t, now(),
		);
	} catch (e) {
		await mpu.abort().catch(() => {});
		if (isNewTrack) await DB.prepare("DELETE FROM tracks WHERE id = ?1 AND current_version_id IS NULL AND NOT EXISTS (SELECT 1 FROM track_versions WHERE track_id = ?1)").bind(track.id).run();
		throw e;
	}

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

uploads.post("/check", async (c) => {
	const input = await body(c, z.object({ files: z.array(z.object({ filename: z.string().max(255), sizeBytes: z.number().int(), modifiedAt: z.number().optional() })).max(5000) }));
	const rows = await c.env.DB.prepare("SELECT track_id, filename, size_bytes, MAX(created_at) AS latest FROM track_versions WHERE user_id = ? AND status = 'ready' GROUP BY size_bytes, LOWER(filename)")
		.bind(c.get("userId"))
		.all<{ track_id: string; filename: string; size_bytes: number; latest: number }>();
	const have = new Map(rows.results.map((r) => [`${r.size_bytes}:${r.filename.toLowerCase()}`, r]));
	// A re-render at the same length is the same size to the byte. One made after the newest version here is a new mix.
	const existing = input.files.flatMap((f, i) => {
		const hit = have.get(`${f.sizeBytes}:${f.filename.toLowerCase()}`);
		return hit && (!f.modifiedAt || hit.latest >= f.modifiedAt - 2000) ? [{ i, track: hit.track_id }] : [];
	});
	return c.json({ existing: existing.map((x) => x.i), tracks: existing.map((x) => x.track) } satisfies UploadCheckResponse);
});

uploads.put("/:versionId/parts/:partNumber", async (c) => {
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.status !== "uploading" || !v.r2_upload_id) fail(409, "not_uploading", "This upload is already finished.");
	const partNumber = Number(c.req.param("partNumber"));
	if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > Math.max(1, Math.ceil(v.size_bytes / PART_SIZE))) fail(400, "bad_part", "Invalid part number.");
	const len = Number(c.req.header("content-length") ?? 0);
	if (!c.req.raw.body || !len) fail(400, "empty_part", "Part body is required (with Content-Length).");
	// No more than was announced: that's what there was room for.
	const most = Math.min(PART_SIZE, v.size_bytes - (partNumber - 1) * PART_SIZE);
	if (len > most) fail(413, "part_too_large", `This part can be at most ${most} bytes.`);
	const part = await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).uploadPart(partNumber, c.req.raw.body);
	return c.json({ partNumber: part.partNumber, etag: part.etag });
});

uploads.post("/:versionId/complete", async (c) => {
	const v = await ownedVersion(c, c.req.param("versionId"));
	// Finished already, and the answer got lost on the way: say it again.
	if (v.status === "ready") return c.json({ ...(await trackJson(c, v.track_id)), uploadedVersionNumber: v.version_number } satisfies CompleteUploadResponse);
	if (v.status !== "uploading" || !v.r2_upload_id) fail(409, "not_uploading", "This upload is already finished.");
	const input = await body(
		c,
		z.object({
			parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string() })).min(1).max(10_000),
			durationMs,
			peaks,
			analysis,
			bars,
			stemOf: z.string().optional(),
		}),
	);
	const parts = [...input.parts].sort((a, b) => a.partNumber - b.partNumber);
	try {
		await c.env.BUCKET.resumeMultipartUpload(v.r2_key, v.r2_upload_id).complete(parts);
	} catch (e) {
		fail(400, "complete_failed", `Could not finish upload: ${(e as Error).message}`);
	}
	const head = await c.env.BUCKET.head(v.r2_key);
	const size = head?.size ?? v.size_bytes;
	const peaksJson = input.peaks ? JSON.stringify(input.peaks) : null;
	const { DB } = c.env;

	// A back-dated render (older than versions already here) slots in by date: it takes the number
	// of the first newer version, later ones move up one, and the current version stays current.
	const newer = await DB.prepare("SELECT MIN(version_number) AS n FROM track_versions WHERE track_id = ? AND id != ? AND status = 'ready' AND created_at > ?")
		.bind(v.track_id, v.id, v.created_at)
		.first<{ n: number | null }>();
	const slot = newer?.n ?? null;

	// Re-rendering without changing anything (common with an export-folder watcher) shouldn't pile
	// up identical versions. Only the same bytes count: every upload is sent in parts of the same
	// size, so equal files have equal etags (waveforms differ a little between devices).
	// - The current version, or any version of the same file name: it's that file again, even if
	//   moving or copying it gave it a new date. An old one must not replace a newer version.
	// - An old mix under a new name ("song_15" sounding like "song_13"): going back to it on
	//   purpose, so it becomes current. Unless it's back-dated: then it's a back catalog.
	const alike = await DB.prepare(
		`SELECT v.* FROM track_versions v JOIN tracks t ON t.id = v.track_id
		 WHERE v.track_id = ?1 AND v.id != ?2 AND v.status = 'ready' AND v.size_bytes = ?4
		   AND (?3 OR v.id = t.current_version_id OR LOWER(v.filename) = LOWER(?5))
		 ORDER BY v.version_number DESC`,
	)
		.bind(v.track_id, v.id, slot != null ? 1 : 0, size, v.filename)
		.all<VersionRow>();
	const heads = head ? await Promise.all(alike.results.map((x) => c.env.BUCKET.head(x.r2_key))) : [];
	const same = alike.results.find((_, i) => heads[i]?.size === size && heads[i]?.etag === head?.etag) ?? null;
	if (same) {
		// The name may still add something: "flies 156BPM C#m.wav" re-saved from the same render.
		await DB.batch([...(input.bars && !same.bars ? [barsUpdate(DB, same.id, input.bars)] : []), ...titleTempoKey(DB, { ...same, filename: v.filename }), DB.prepare("DELETE FROM track_versions WHERE id = ?").bind(v.id)]);
		c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [v.r2_key]));
		return c.json({ ...(await trackJson(c, v.track_id)), duplicateOfVersion: same.version_number } satisfies CompleteUploadResponse);
	}

	const prev = await DB.prepare(
		"SELECT p.* FROM tracks t JOIN track_versions p ON p.id = t.current_version_id WHERE t.id = ? AND p.id != ?",
	)
		.bind(v.track_id, v.id)
		.first<VersionRow>();

	const stmts = [
		DB.prepare("UPDATE track_versions SET status = 'ready', r2_upload_id = NULL, size_bytes = ?, duration_ms = ?, peaks = ? WHERE id = ?").bind(
			size,
			input.durationMs ?? null,
			peaksJson,
			v.id,
		),
	];
	if (slot == null) {
		stmts.push(
			DB.prepare(
				"UPDATE track_versions SET version_number = 1 + (SELECT COALESCE(MAX(o.version_number), 0) FROM track_versions o WHERE o.track_id = ?1 AND o.id != ?2 AND o.status = 'ready') WHERE id = ?2",
			).bind(v.track_id, v.id),
		);
		// created_at is when the upload started, or the render date for back-catalog imports.
		stmts.push(DB.prepare("UPDATE tracks SET current_version_id = ?, updated_at = MAX(updated_at, ?) WHERE id = ?").bind(v.id, v.created_at, v.track_id));
		// Tempo/key typed in on the previous version carry over (a new mix rarely changes either).
		// But not a tempo when the new file states its own.
		if (prev?.bpm_manual && !input.bars?.bpm) stmts.push(DB.prepare("UPDATE track_versions SET bpm = ?, bpm_manual = 1 WHERE id = ?").bind(prev.bpm, v.id));
		if (prev?.key_manual) stmts.push(DB.prepare("UPDATE track_versions SET musical_key = ?, key_manual = 1 WHERE id = ?").bind(prev.musical_key, v.id));
	} else {
		stmts.push(
			DB.prepare("UPDATE track_versions SET version_number = version_number + 1 WHERE track_id = ? AND id != ? AND version_number >= ?").bind(v.track_id, v.id, slot),
			DB.prepare("UPDATE track_versions SET version_number = ? WHERE id = ?").bind(slot, v.id),
		);
	}
	const grid = slot == null && prev?.bars ? carryBars(input.bars ?? null, JSON.parse(prev.bars) as BarInfo, sameLength(prev.duration_ms, input.durationMs)) : input.bars;
	if (grid) stmts.push(barsUpdate(DB, v.id, grid));
	if (input.analysis) stmts.push(analysisUpdate(DB, v.id, input.analysis));
	// Tempo/key in the file name beat detection (and a value carried over from the last version).
	stmts.push(...titleTempoKey(DB, { ...v, bpm_manual: 0, key_manual: 0 }));
	await DB.batch(stmts);
	await refreshStatus(DB, v.track_id, slot == null);
	// A new song may be a stem of an existing one (or existing tracks may be stems of it).
	const parent = await DB.prepare("SELECT parent_id FROM tracks WHERE id = ?").bind(v.track_id).first<{ parent_id: string | null }>();
	const waitUntil = (p: Promise<unknown>) => c.executionCtx.waitUntil(p);
	const loose = !!parent && !parent.parent_id;
	// Added to a song as a stem. (The song may have been deleted meanwhile: then it's on its own.)
	const filed = loose && input.stemOf ? await fileAsStem(c.env, c.get("userId"), v.track_id, input.stemOf, waitUntil) : null;
	const tidy = loose && !input.stemOf ? await regroup(c.env, c.get("userId"), { mergeDuplicates: false, waitUntil }) : null;
	// Filing as a stem can fold this track into an existing stem; answer with wherever the version ended up.
	// If that stem already had this exact audio, the new copy is gone and the old one stands for it.
	const kept = (filed ?? tidy?.replaced)?.get(v.id);
	const home = await DB.prepare("SELECT track_id, version_number FROM track_versions WHERE id = ?").bind(kept ?? v.id).first<{ track_id: string; version_number: number }>();
	return c.json({
		...(await trackJson(c, home?.track_id ?? v.track_id)),
		uploadedVersionNumber: home?.version_number,
		...(kept ? { duplicateOfVersion: home?.version_number } : {}),
	} satisfies CompleteUploadResponse);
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
library.get("/", async (c) => {
	const userId = c.get("userId");
	// Libraries from before stems: merge leftover duplicates and file stems once.
	const user = await c.env.DB.prepare("SELECT regrouped_at FROM users WHERE id = ?").bind(userId).first<{ regrouped_at: number | null }>();
	if (user && !user.regrouped_at) {
		await regroup(c.env, userId, { mergeDuplicates: true, waitUntil: (p) => c.executionCtx.waitUntil(p) });
		await c.env.DB.prepare("UPDATE users SET regrouped_at = ? WHERE id = ?").bind(now(), userId).run();
	}
	c.executionCtx.waitUntil(purge(c.env, userId, "expired"));
	return c.json(await loadLibrary(ctxOf(c), userId));
});

export const tracks = createRouter();

tracks.get("/:id", async (c) => c.json(await trackJson(c, c.req.param("id"))));

tracks.patch("/:id", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const input = await body(
		c,
		z.object({
			title: z.string().trim().min(1).max(200).optional(),
			tagIds: z.array(z.string()).max(50).optional(),
			notesText: z.string().max(20000).optional(),
			notesBullets: z.string().max(20000).optional(),
			/** From apps that don't know the two are separate: whichever is showing. */
			notes: z.string().max(20000).optional(),
			notesStyle: z.enum(["text", "list"]).optional(),
			/** Song details; an empty string or null clears one. */
			artist: details,
			album: details,
			genre: details,
			producer: details,
			vocalist: details,
			samples: z.string().trim().max(2000).nullable().optional(),
			year: z.number().int().min(1000).max(9999).nullable().optional(),
			/** When it was starred (it may have waited for a connection); null when it isn't a favorite. */
			favoriteAt: z.number().int().positive().nullable().optional(),
			/** A status, or "auto" to hand it back to Pocket. */
			status: z.enum(["idea", "wip", "mixing", "refining", "done", "none", "auto"]).optional(),
			/** File under a song as a stem, or null: "this is its own song" (also dismisses a suggestion). */
			parentId: z.string().nullable().optional(),
			/** Fold this track into another song as one of its versions. Answers with that song. */
			versionOf: z.string().optional(),
		}),
	);
	if (input.versionOf) {
		const ok = await mergeAsVersion(c.env, c.get("userId"), t.id, input.versionOf, (p) => c.executionCtx.waitUntil(p));
		if (!ok) fail(400, "bad_target", "Can't merge into that song.");
		if (input.title !== undefined) {
			await c.env.DB.prepare("UPDATE tracks SET title = ?, title_key = ? WHERE id = ?")
				.bind(input.title, titleKey(input.title), input.versionOf)
				.run();
		}
		await refreshStatus(c.env.DB, input.versionOf, false);
		return c.json(await trackJson(c, input.versionOf));
	}
	if (input.parentId !== undefined) {
		const waitUntil = (p: Promise<unknown>) => c.executionCtx.waitUntil(p);
		const ok = input.parentId ? await fileAsStem(c.env, c.get("userId"), t.id, input.parentId, waitUntil) : await makeOwnSong(c.env, c.get("userId"), t.id);
		if (!ok) fail(400, "bad_parent", "That song can't hold stems.");
		// Filing can fold it into an existing stem of the same name.
		const still = await c.env.DB.prepare("SELECT id FROM tracks WHERE id = ?").bind(t.id).first();
		if (!still) return c.body(null, 204);
	}
	const { DB } = c.env;
	const stmts: D1PreparedStatement[] = [];
	if (input.status === "none") {
		stmts.push(DB.prepare("UPDATE tracks SET no_status = 1, status_auto = 0 WHERE id = ?").bind(t.id));
	} else if (input.status && input.status !== "auto") {
		stmts.push(DB.prepare("UPDATE tracks SET status = ?, status_auto = 0, no_status = 0 WHERE id = ?").bind(input.status, t.id));
	} else if (input.status === "auto") {
		stmts.push(DB.prepare("UPDATE tracks SET status_auto = 1, no_status = 0 WHERE id = ?").bind(t.id));
	}
	if (input.notes !== undefined || input.notesText !== undefined || input.notesBullets !== undefined || input.notesStyle) {
		let { text, bullets } = notesOfRow(t);
		if (input.notes !== undefined) {
			// An older app switching styles sends the one turned into the other: only fill an empty one with that.
			const switching = !!input.notesStyle && input.notesStyle !== (t.notes_style === "list" ? "list" : "text");
			if ((input.notesStyle ?? t.notes_style) === "list") bullets = switching && bullets ? bullets : input.notes;
			else text = switching && text ? text : input.notes;
		}
		stmts.push(DB.prepare("UPDATE tracks SET notes = ?, notes_bullets = ? WHERE id = ?").bind(input.notesText ?? text, input.notesBullets ?? bullets, t.id));
	}
	if (input.notesStyle) stmts.push(DB.prepare("UPDATE tracks SET notes_style = ? WHERE id = ?").bind(input.notesStyle, t.id));
	for (const field of ["artist", "album", "genre", "year", "producer", "vocalist", "samples"] as const) {
		const value = input[field];
		if (value === undefined) continue;
		stmts.push(DB.prepare(`UPDATE tracks SET ${field} = ? WHERE id = ?`).bind(value === "" ? null : value, t.id));
	}
	if (input.favoriteAt !== undefined) stmts.push(DB.prepare("UPDATE tracks SET favorite_at = ? WHERE id = ?").bind(input.favoriteAt, t.id));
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
	// updated_at stays: it's for new versions, and editing a song mustn't move it in the library.
	if (stmts.length) await DB.batch(stmts);
	if (input.status === "auto") await refreshStatus(DB, t.id, false);
	return c.json(await trackJson(c, t.id));
});

/** To Recently deleted, or with `?forever=1` straight out. */
tracks.delete("/:id", async (c) => {
	await deleteTrack(c, await ownedTrack(c, c.req.param("id")), c.req.query("forever") === "1");
	return c.body(null, 204);
});

/** Every file of every stem of a song. (A stem's own `currentVersion` is only its newest.) */
tracks.get("/:id/stems", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const { results } = await c.env.DB.prepare(
		"SELECT v.* FROM track_versions v JOIN tracks s ON s.id = v.track_id WHERE s.parent_id = ? AND v.status = 'ready' ORDER BY v.track_id, v.version_number DESC",
	)
		.bind(t.id)
		.all<VersionRow>();
	const ctx = ctxOf(c);
	return c.json(await Promise.all(results.map((v) => toVersion(ctx, v))));
});

tracks.get("/:id/versions", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const { results } = await c.env.DB.prepare("SELECT * FROM track_versions WHERE track_id = ? AND status = 'ready' ORDER BY version_number DESC")
		.bind(t.id)
		.all<VersionRow>();
	const ctx = ctxOf(c);
	return c.json(await Promise.all(results.map((v) => toVersion(ctx, v))));
});

/**
 * Backfill waveform/duration/analysis (computed later by a client that could decode the file), or
 * set tempo/key by hand (`bpm`/`key`: a value pins it, null hands it back to detection).
 * `fileBars` is what a client read from the file; `bars` is set by hand (null: read the file again).
 * `label` and `name` are what the owner calls it (null: its number and its file's name).
 */
tracks.patch("/:id/versions/:versionId", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.track_id !== t.id) fail(404, "not_found", "Version not found.");
	const input = await body(c, z.object({ durationMs, peaks, analysis, bpm, key: musicalKey, bars, fileBars: bars, label: oneLine(MAX_VERSION_LABEL), name: oneLine(MAX_VERSION_NAME), madeFor: z.string().max(64).nullable().optional(), flares: z.array(z.enum(VERSION_FLARES.map((f) => f.id))).max(20).optional() }));
	const { DB } = c.env;
	const stmts = [
		DB.prepare("UPDATE track_versions SET duration_ms = COALESCE(?, duration_ms), peaks = COALESCE(?, peaks) WHERE id = ?").bind(
			input.durationMs ?? null,
			input.peaks ? JSON.stringify(input.peaks) : null,
			v.id,
		),
	];
	// Another device may have read or set them meanwhile.
	if (input.fileBars && !v.bars) stmts.push(barsUpdate(DB, v.id, input.fileBars));
	if (input.bars !== undefined) stmts.push(input.bars ? barsUpdate(DB, v.id, input.bars) : DB.prepare("UPDATE track_versions SET bars = NULL WHERE id = ?").bind(v.id));
	if (input.label !== undefined) stmts.push(DB.prepare("UPDATE track_versions SET label = ? WHERE id = ?").bind(input.label, v.id));
	if (input.name !== undefined) stmts.push(DB.prepare("UPDATE track_versions SET name = ? WHERE id = ?").bind(input.name, v.id));
	if (input.madeFor !== undefined) stmts.push(DB.prepare("UPDATE track_versions SET made_for = ? WHERE id = ?").bind(input.madeFor, v.id));
	if (input.flares) stmts.push(DB.prepare("UPDATE track_versions SET flares = ? WHERE id = ?").bind(input.flares.length ? JSON.stringify([...new Set(input.flares)]) : null, v.id));
	if (input.analysis) stmts.push(analysisUpdate(DB, v.id, input.analysis));
	if (input.bpm !== undefined) {
		// Clearing a typed tempo also clears analyzed_at so a client re-detects it.
		stmts.push(
			input.bpm === null
				? DB.prepare("UPDATE track_versions SET bpm = json_extract(bars, '$.bpm'), bpm_manual = 0, analyzed_at = NULL WHERE id = ?").bind(v.id)
				: DB.prepare("UPDATE track_versions SET bpm = ?, bpm_manual = 1 WHERE id = ?").bind(roundBpm(input.bpm), v.id),
		);
	}
	if (input.key !== undefined) {
		stmts.push(
			input.key === null || input.key === ""
				? DB.prepare("UPDATE track_versions SET musical_key = NULL, key_manual = 0, analyzed_at = NULL WHERE id = ?").bind(v.id)
				: DB.prepare("UPDATE track_versions SET musical_key = ?, key_manual = 1 WHERE id = ?").bind(input.key, v.id),
		);
	}
	await DB.batch(stmts);
	// Measured only now: how long it is says something about how far it is.
	if (input.durationMs && input.durationMs !== v.duration_ms) await refreshStatus(DB, t.id, false);
	return c.json(await toVersion(ctxOf(c), await ownedVersion(c, v.id)));
});

tracks.post("/:id/current", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const { versionId } = await body(c, z.object({ versionId: z.string() }));
	const v = await ownedVersion(c, versionId);
	if (v.track_id !== t.id || v.status !== "ready") fail(400, "bad_version", "That version can't be made current.");
	await c.env.DB.prepare("UPDATE tracks SET current_version_id = ?, updated_at = ? WHERE id = ?").bind(v.id, now(), t.id).run();
	await refreshStatus(c.env.DB, t.id, false);
	return c.json(await trackJson(c, t.id));
});

/** "That isn't a version of this song": it becomes a stem of it, or its own song. */
tracks.post("/:id/versions/:versionId/split", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	const v = await ownedVersion(c, c.req.param("versionId"));
	if (v.track_id !== t.id || v.status !== "ready") fail(404, "not_found", "Version not found.");
	const { as } = await body(c, z.object({ as: z.enum(["stem", "song"]) }));
	const id = await splitVersion(c.env, c.get("userId"), t, v, as, (p) => c.executionCtx.waitUntil(p));
	if (!id) fail(400, "only_version", "It's the song's only version.");
	await refreshStatus(c.env.DB, t.id, false);
	await refreshStatus(c.env.DB, id, false);
	const [made] = await loadTracks(ctxOf(c), c.get("userId"), id);
	return c.json({ from: await trackJson(c, t.id), made: made ?? null } satisfies SplitVersionResponse);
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
	const keep = v.status === "ready" ? await trashVersion(DB, t, v) : null;
	await DB.batch([
		...(keep ? [keep] : []),
		// Notes belong to a version: they go with it (and are kept with it, see trashVersion).
		DB.prepare("DELETE FROM notes WHERE version_id = ?").bind(v.id),
		DB.prepare("DELETE FROM track_versions WHERE id = ?").bind(v.id),
		DB.prepare("UPDATE tracks SET current_version_id = CASE WHEN current_version_id = ? THEN ? ELSE current_version_id END, updated_at = ? WHERE id = ?")
			.bind(v.id, next.id, now(), t.id),
	]);
	if (!keep) c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [v.r2_key]));
	await refreshStatus(DB, t.id, false);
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
	await checkRoom(c, len, oldKey ? ((await c.env.BUCKET.head(oldKey))?.size ?? 0) : 0);
	const key = `u/${c.get("userId")}/c/${id}-${randomToken(6)}.${ext}`;
	await c.env.BUCKET.put(key, c.req.raw.body, { httpMetadata: { contentType: type } });
	await c.env.DB.prepare(`UPDATE ${table} SET cover_key = ? WHERE id = ?`).bind(key, id).run();
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [oldKey]));
}

tracks.put("/:id/cover", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	await putCover(c, "tracks", t.id, t.cover_key);
	return c.json(await trackJson(c, t.id));
});

tracks.delete("/:id/cover", async (c) => {
	const t = await ownedTrack(c, c.req.param("id"));
	await c.env.DB.prepare("UPDATE tracks SET cover_key = NULL WHERE id = ?").bind(t.id).run();
	c.executionCtx.waitUntil(deleteObjects(c.env.BUCKET, [t.cover_key]));
	return c.json(await trackJson(c, t.id));
});
