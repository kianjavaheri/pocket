import type { Context } from "hono";
import { type PublicNote, type PublicShare, type Share, type Track, type TrackVersion, versionTagSaid } from "../../../shared/types.ts";
import { type AppEnv, createRouter, fail, newId, now, originOf } from "../context.ts";
import { hashPassword, hmac, randomToken, safeEqual, verifyPassword } from "../lib/crypto.ts";
import { type Ctx, loadPacks, loadTracks, toVersion, type VersionRow } from "../lib/library.ts";
import { signMediaUrl } from "../lib/media.ts";
import { body, z } from "../lib/validate.ts";
import { hubFor } from "../live.ts";
import { type NoteRow, threadOf } from "./collections.ts";

type ShareRow = {
	token: string;
	user_id: string;
	kind: "track" | "pack";
	target_id: string;
	created_at: number;
	revoked_at: number | null;
	expires_at: number | null;
	password_hash: string | null;
	allow_download: number;
	allow_comments: number;
	show_notes: number;
	show_version: number;
	/** An A/B link: the versions in A and in B. */
	ab_a: string | null;
	ab_b: string | null;
};

const shareUrl = (origin: string, token: string) => `${origin}/s/${token}`;
const toShare = (origin: string, s: ShareRow): Share => ({
	token: s.token,
	kind: s.kind,
	targetId: s.target_id,
	url: shareUrl(origin, s.token),
	expiresAt: s.expires_at ?? null,
	hasPassword: !!s.password_hash,
	allowDownload: !!s.allow_download,
	allowComments: s.allow_comments !== 0,
	showNotes: !!s.show_notes,
	showVersion: !!s.show_version,
	ab: s.ab_a && s.ab_b ? [s.ab_a, s.ab_b] : null,
	createdAt: s.created_at,
});

const settings = z.object({
	expiresInMs: z
		.number()
		.int()
		.min(60_000)
		.max(400 * 24 * 3600_000)
		.nullable()
		.optional(),
	password: z.string().max(200).nullable().optional(),
	allowDownload: z.boolean().optional(),
	allowComments: z.boolean().optional(),
	showNotes: z.boolean().optional(),
	showVersion: z.boolean().optional(),
});

/** Apply settings to a row (hashing a new password). */
async function applySettings(row: ShareRow, input: z.infer<typeof settings>): Promise<ShareRow> {
	const next = { ...row };
	if (input.expiresInMs !== undefined) next.expires_at = input.expiresInMs === null ? null : now() + input.expiresInMs;
	if (input.password !== undefined) next.password_hash = input.password ? await hashPassword(input.password) : null;
	if (input.allowDownload !== undefined) next.allow_download = input.allowDownload ? 1 : 0;
	if (input.allowComments !== undefined) next.allow_comments = input.allowComments ? 1 : 0;
	if (input.showNotes !== undefined) next.show_notes = input.showNotes ? 1 : 0;
	if (input.showVersion !== undefined) next.show_version = input.showVersion ? 1 : 0;
	return next;
}

/** A song can have several live links (merging songs brings theirs along); the app shows one, so it stands for all. (Each A/B pair is a link of its own.) */
const saveSettings = (db: D1Database, r: ShareRow) =>
	db
		.prepare(
			"UPDATE shares SET expires_at = ?, password_hash = ?, allow_download = ?, allow_comments = ?, show_notes = ?, show_version = ? WHERE user_id = ? AND kind = ? AND target_id = ? AND ab_a IS ? AND ab_b IS ? AND revoked_at IS NULL AND (token = ? OR expires_at IS NULL OR expires_at > ?)",
		)
		.bind(r.expires_at, r.password_hash, r.allow_download, r.allow_comments, r.show_notes, r.show_version, r.user_id, r.kind, r.target_id, r.ab_a, r.ab_b, r.token, now())
		.run();

const isLive = (s: ShareRow) => !s.revoked_at && (s.expires_at == null || s.expires_at > now());

export const shares = createRouter();

shares.get("/", async (c) => {
	const { results } = await c.env.DB.prepare("SELECT * FROM shares WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC")
		.bind(c.get("userId"))
		.all<ShareRow>();
	return c.json(results.filter(isLive).map((s) => toShare(originOf(c.req.raw), s)));
});

/** Get (or create) the link for a track. Settings, if given, are applied either way. */
shares.post("/", async (c) => {
	const input = await body(c, settings.extend({ kind: z.enum(["track", "pack"]), targetId: z.string(), /** Two versions of the song (or of its stems) to compare. */ ab: z.tuple([z.string(), z.string()]).optional() }));
	const userId = c.get("userId");
	const table = input.kind === "track" ? "tracks" : "packs";
	const owns = await c.env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND user_id = ?`).bind(input.targetId, userId).first();
	if (!owns) fail(404, "not_found", `${input.kind === "track" ? "Track" : "Collection"} not found.`);
	const [a, b] = input.ab ?? [null, null];
	if (a && b) {
		const n = await c.env.DB.prepare(
			"SELECT COUNT(*) AS n FROM track_versions v JOIN tracks t ON t.id = v.track_id WHERE v.id IN (?1, ?2) AND v.status = 'ready' AND v.user_id = ?3 AND (t.id = ?4 OR t.parent_id = ?4)",
		)
			.bind(a, b, userId, input.targetId)
			.first<{ n: number }>();
		if (input.kind !== "track" || n?.n !== 2) fail(400, "bad_versions", "Pick two versions of this song.");
	}
	// Reuse the existing live link for the same target.
	const existing = await c.env.DB.prepare(
		"SELECT * FROM shares WHERE user_id = ? AND kind = ? AND target_id = ? AND ab_a IS ? AND ab_b IS ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC",
	)
		.bind(userId, input.kind, input.targetId, a, b, now())
		.first<ShareRow>();
	if (existing) {
		const next = await applySettings(existing, input);
		await saveSettings(c.env.DB, next);
		return c.json(toShare(originOf(c.req.raw), next));
	}
	const base: ShareRow = {
		token: randomToken(12),
		user_id: userId,
		kind: input.kind,
		target_id: input.targetId,
		created_at: now(),
		revoked_at: null,
		expires_at: null,
		password_hash: null,
		allow_download: 0,
		allow_comments: 1,
		show_notes: 0,
		show_version: 0,
		ab_a: a,
		ab_b: b,
	};
	const row = await applySettings(base, input);
	await c.env.DB.prepare(
		"INSERT INTO shares (token, user_id, kind, target_id, created_at, expires_at, password_hash, allow_download, allow_comments, show_notes, show_version, ab_a, ab_b) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(row.token, row.user_id, row.kind, row.target_id, row.created_at, row.expires_at, row.password_hash, row.allow_download, row.allow_comments, row.show_notes, row.show_version, row.ab_a, row.ab_b)
		.run();
	return c.json(toShare(originOf(c.req.raw), row), 201);
});

shares.patch("/:token", async (c) => {
	const input = await body(c, settings);
	const row = await c.env.DB.prepare("SELECT * FROM shares WHERE token = ? AND user_id = ? AND revoked_at IS NULL")
		.bind(c.req.param("token"), c.get("userId"))
		.first<ShareRow>();
	if (!row) fail(404, "not_found", "Link not found.");
	const next = await applySettings(row, input);
	await saveSettings(c.env.DB, next);
	return c.json(toShare(originOf(c.req.raw), next));
});

shares.delete("/:token", async (c) => {
	// "Stop sharing" means the song: every link to it goes. (An A/B link is on its own.)
	await c.env.DB.prepare(
		`UPDATE shares SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL
		   AND (kind, target_id, COALESCE(ab_a, ''), COALESCE(ab_b, '')) IN (SELECT kind, target_id, COALESCE(ab_a, ''), COALESCE(ab_b, '') FROM shares WHERE token = ?3 AND user_id = ?2)`,
	)
		.bind(now(), c.get("userId"), c.req.param("token"))
		.run();
	return c.body(null, 204);
});

// ---------------------------------------------------------------- public side

/**
 * Proof that a visitor knows a share's password. Derived from the stored hash, so changing or
 * removing the password invalidates every key handed out before.
 */
const accessKey = (env: Env, s: ShareRow) => hmac(env.MEDIA_SECRET, `share:${s.token}:${s.password_hash}`);

async function liveShare(env: Env, token: string): Promise<ShareRow | null> {
	const s = await env.DB.prepare("SELECT * FROM shares WHERE token = ?").bind(token).first<ShareRow>();
	return s && isLive(s) ? s : null;
}

async function hasAccess(env: Env, s: ShareRow, key: string | undefined | null): Promise<boolean> {
	if (!s.password_hash) return true;
	return !!key && safeEqual(await accessKey(env, s), key);
}

/** What's behind a link. Null when that was deleted. */
async function filesOf(ctx: Ctx, s: ShareRow): Promise<{ title: string; /** The collection's own. */ coverUrl?: string | null; files: { track: Track; version: TrackVersion; name: string }[] } | null> {
	if (s.ab_a && s.ab_b) {
		const [song] = await loadTracks(ctx, s.user_id, s.target_id);
		const { results } = await ctx.env.DB.prepare("SELECT * FROM track_versions WHERE id IN (?, ?) AND user_id = ? AND status = 'ready'").bind(s.ab_a, s.ab_b, s.user_id).all<VersionRow>();
		const files = await Promise.all(
			[s.ab_a, s.ab_b].map(async (id) => {
				const v = results.find((r) => r.id === id);
				const own = !v || v.track_id === song?.id ? song : (await loadTracks(ctx, s.user_id, v.track_id))[0];
				if (!v || !own || !song) return null;
				const version = await toVersion(ctx, v);
				const tag = versionTagSaid(version);
				return { track: { ...own, coverUrl: song.coverUrl }, version, name: own.id === song.id ? tag : own.versionCount > 1 ? `${own.title} ${tag}` : own.title };
			}),
		);
		const both = files.filter((f) => f !== null);
		return song && both.length === 2 ? { title: song.title, files: both } : null;
	}
	const [pack] = s.kind === "pack" ? await loadPacks(ctx, s.user_id, s.target_id) : [];
	if (s.kind === "pack" && !pack) return null;
	const all = s.kind === "track" ? await loadTracks(ctx, s.user_id, s.target_id) : await loadTracks(ctx, s.user_id);
	const byId = new Map(all.map((t) => [t.id, t]));
	const files = (pack ? pack.trackIds : [s.target_id]).flatMap((id) => {
		const track = byId.get(id);
		return track?.currentVersion ? [{ track, version: track.currentVersion, name: versionTagSaid(track.currentVersion) }] : [];
	});
	return files.length ? { title: pack ? pack.name : files[0]!.track.title, coverUrl: pack?.coverUrl, files } : null;
}

export type ResolvedShare = { state: "ok"; share: PublicShare; key: string } | { state: "locked" } | null;

/** Resolve a share token into public data (no auth). `key` unlocks password-protected links. */
export async function resolveShare(env: Env, origin: string, token: string, key?: string | null): Promise<ResolvedShare> {
	const s = await liveShare(env, token);
	if (!s) return null;
	if (!(await hasAccess(env, s, key))) return { state: "locked" };
	const [owner, found] = await Promise.all([
		env.DB.prepare("SELECT display_name FROM users WHERE id = ?").bind(s.user_id).first<{ display_name: string }>(),
		filesOf({ env, origin }, s),
	]);
	if (!found) return null;
	const { title, files, coverUrl = null } = found;
	const keys = new Map<string, string>();
	if (s.allow_download) {
		const { results } = await env.DB.prepare(
			"SELECT id, r2_key FROM track_versions WHERE id IN (SELECT value FROM json_each(?))",
		)
			.bind(JSON.stringify(files.map((f) => f.version.id)))
			.all<{ id: string; r2_key: string }>();
		for (const r of results) keys.set(r.id, r.r2_key);
	}
	return {
		state: "ok",
		key: s.password_hash ? await accessKey(env, s) : "",
		share: {
			kind: s.kind,
			title,
			coverUrl,
			ownerName: owner?.display_name ?? "",
			createdAt: s.created_at,
			expiresAt: s.expires_at ?? null,
			allowComments: s.allow_comments !== 0,
			showNotes: !!s.show_notes,
			ab: !!s.ab_a,
			tracks: await Promise.all(
				files.map(async ({ track: t, version: v, name }) => {
					const r2 = keys.get(v.id);
					return {
						id: t.id,
						versionId: v.id,
						title: t.title,
						artist: t.artist,
						producer: t.producer ?? null,
						version: s.show_version && !s.ab_a ? versionTagSaid(v) : null,
						// Which version it is stays between us, unless it's to be shown.
						name: s.ab_a ? name : t.title,
						bpm: v.bpm,
						key: v.key,
						bars: v.bars ?? null,
						bpmManual: v.bpmManual,
						lufs: v.lufs,
						durationMs: v.durationMs,
						peaks: v.peaks,
						coverUrl: t.coverUrl,
						streamUrl: v.url,
						downloadUrl: r2 ? `${await signMediaUrl(origin, env.MEDIA_SECRET, r2)}&dl=${encodeURIComponent(v.filename)}` : null,
					};
				}),
			),
		},
	};
}

/** Check a password; on success returns the access key the page/API uses from then on. */
export async function unlockShare(env: Env, token: string, password: string): Promise<string | null> {
	const s = await liveShare(env, token);
	if (!s?.password_hash) return s ? "" : null;
	return (await verifyPassword(password, s.password_hash)) ? accessKey(env, s) : null;
}

export const publicShares = createRouter();

publicShares.get("/:token", async (c) => {
	const r = await resolveShare(c.env, originOf(c.req.raw), c.req.param("token"), c.req.header("x-share-key"));
	if (!r) fail(404, "not_found", "This link is no longer available.");
	if (r.state === "locked") fail(401, "password_required", "This link needs a password.");
	return c.json(r.share);
});

publicShares.post("/:token/unlock", async (c) => {
	const { password } = await body(c, z.object({ password: z.string().max(200) }));
	const key = await unlockShare(c.env, c.req.param("token"), password);
	if (key === null) fail(401, "wrong_password", "Wrong password.");
	return c.json({ key });
});

/** A link that's still on, and the visitor may use. */
async function openShare(c: Context<AppEnv>): Promise<ShareRow> {
	const s = await liveShare(c.env, c.req.param("token")!);
	if (!s) fail(404, "not_found", "This link is no longer available.");
	if (!(await hasAccess(c.env, s, c.req.header("x-share-key")))) fail(401, "password_required", "This link needs a password.");
	return s;
}
/** The versions a link plays. */
async function versionsOf(env: Env, s: ShareRow): Promise<{ id: string; track_id: string; title: string }[]> {
	const which = s.ab_a
		? "v.id IN (?1, ?2)"
		: s.kind === "track"
			? "v.id = t.current_version_id AND t.id = ?1 AND ?2 IS NULL"
			: "v.id = t.current_version_id AND t.id IN (SELECT track_id FROM pack_tracks WHERE pack_id = ?1) AND ?2 IS NULL";
	const { results } = await env.DB.prepare(`SELECT v.id, v.track_id, t.title FROM track_versions v JOIN tracks t ON t.id = v.track_id WHERE ${which} AND v.user_id = ?3`)
		.bind(s.ab_a ?? s.target_id, s.ab_b, s.user_id)
		.all<{ id: string; track_id: string; title: string }>();
	return results;
}

/**
 * What's written on the songs, as far as this visitor may see it: all of it when the owner shows that, and otherwise the
 * comments whose ids they know (their browser keeps the ones they left themselves) with the answers to those.
 */
publicShares.post("/:token/notes", async (c) => {
	const input = await body(c, z.object({ mine: z.array(z.string().max(60)).max(200) }));
	const s = await openShare(c);
	const versions = await versionsOf(c.env, s);
	const { results } = await c.env.DB.prepare("SELECT * FROM notes WHERE user_id = ?1 AND (version_id IN (SELECT value FROM json_each(?2)) OR (general = 1 AND track_id IN (SELECT value FROM json_each(?3)))) ORDER BY at_ms, created_at LIMIT 2000")
		.bind(s.user_id, JSON.stringify(versions.map((v) => v.id)), JSON.stringify(versions.map((v) => v.track_id)))
		.all<NoteRow>();
	const mine = new Set(input.mine);
	// A to-do that's checked off is no news to anyone.
	const seen = new Set(results.filter((n) => !n.parent_id && (s.show_notes ? !(n.kind === "todo" && n.done_at) : n.author_name && mine.has(n.id))).map((n) => n.id));
	// Someone answering in a thread sees that thread.
	const shown = results.filter((n) => seen.has(n.parent_id ?? n.id));
	return c.json(
		shown.map(
			(n): PublicNote => ({
				id: n.id,
				parentId: n.parent_id ?? null,
				trackId: n.track_id,
				versionId: n.version_id!,
				atMs: n.at_ms,
				endMs: n.end_ms ?? null,
				general: !!n.general,
				body: n.body,
				author: n.author_name ?? null,
				createdAt: n.created_at,
			}),
		),
	);
});

/** A listener leaves a timestamped comment, or answers one; it lands in the owner's notes as a comment. */
publicShares.post("/:token/comments", async (c) => {
	const input = await body(
		c,
		z.object({
			trackId: z.string(),
			/** Which of the two, on an A/B link. */
			versionId: z.string().optional(),
			atMs: z.number().int().min(0).default(0),
			/** About the whole song. */
			general: z.boolean().optional(),
			endMs: z.number().int().min(0).nullable().optional(),
			name: z.string().trim().min(1).max(60),
			body: z.string().trim().min(1).max(1000),
			parentId: z.string().max(60).nullable().optional(),
		}),
	);
	const s = await openShare(c);
	if (!s.allow_comments) fail(403, "comments_off", "Comments are turned off for this link.");
	const versions = await versionsOf(c.env, s);
	// (A page from before a new version came still says the old one: it's about the song all the same.)
	const on = versions.find((v) => v.id === input.versionId) ?? versions.find((v) => v.track_id === input.trackId);
	if (!on) fail(404, "not_found", "Track not found.");
	const parent = input.parentId ? await threadOf(c.env.DB, s.user_id, input.parentId) : null;
	// Without the owner's notes on show, only what a listener wrote can be answered.
	const visible = parent && versions.some((v) => v.id === parent.version_id || (parent.general && v.track_id === parent.track_id)) && (s.show_notes || parent.author_name);
	if (input.parentId && !visible) fail(404, "not_found", "That comment was deleted.");
	// Keep a public form from flooding someone's notes.
	const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM notes WHERE share_token = ? AND created_at > ?")
		.bind(s.token, now() - 3600_000)
		.first<{ n: number }>();
	if ((recent?.n ?? 0) >= 60) fail(429, "slow_down", "Too many comments. Try again later.");
	const id = newId();
	const at =
		parent ??
		(input.general
			? { track_id: on.track_id, version_id: on.id, at_ms: 0, end_ms: null, general: 1 }
			: { track_id: on.track_id, version_id: on.id, at_ms: input.atMs, end_ms: input.endMs != null && input.endMs > input.atMs ? input.endMs : null, general: 0 });
	await c.env.DB.prepare(
		"INSERT INTO notes (id, track_id, version_id, user_id, kind, at_ms, end_ms, body, author_name, share_token, parent_id, general, created_at) VALUES (?, ?, ?, ?, 'comment', ?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(id, at.track_id, at.version_id, s.user_id, at.at_ms, at.end_ms, input.body, input.name, s.token, parent?.id ?? null, at.general ?? 0, now())
		.run();
	const hub = hubFor(c.executionCtx, s.user_id);
	c.executionCtx.waitUntil(hub.notify("", "notes").then(() => hub.comment({ id, trackId: at.track_id, title: on.title, name: input.name, text: input.body.slice(0, 300) })));
	return c.json({ ok: true, id }, 201);
});
