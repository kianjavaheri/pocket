import type { PublicShare, Share } from "../../../shared/types.ts";
import { createRouter, fail, newId, now, originOf } from "../context.ts";
import { hashPassword, hmac, randomToken, safeEqual, verifyPassword } from "../lib/crypto.ts";
import { loadPacks, loadTracks } from "../lib/library.ts";
import { signMediaUrl } from "../lib/media.ts";
import { body, z } from "../lib/validate.ts";
import { hubFor } from "../live.ts";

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
});

/** Apply settings to a row (hashing a new password). */
async function applySettings(row: ShareRow, input: z.infer<typeof settings>): Promise<ShareRow> {
	const next = { ...row };
	if (input.expiresInMs !== undefined) next.expires_at = input.expiresInMs === null ? null : now() + input.expiresInMs;
	if (input.password !== undefined) next.password_hash = input.password ? await hashPassword(input.password) : null;
	if (input.allowDownload !== undefined) next.allow_download = input.allowDownload ? 1 : 0;
	if (input.allowComments !== undefined) next.allow_comments = input.allowComments ? 1 : 0;
	return next;
}

/** A song can have several live links (merging songs brings theirs along); the app shows one, so it stands for all. */
const saveSettings = (db: D1Database, r: ShareRow) =>
	db
		.prepare(
			"UPDATE shares SET expires_at = ?, password_hash = ?, allow_download = ?, allow_comments = ? WHERE user_id = ? AND kind = ? AND target_id = ? AND revoked_at IS NULL AND (token = ? OR expires_at IS NULL OR expires_at > ?)",
		)
		.bind(r.expires_at, r.password_hash, r.allow_download, r.allow_comments, r.user_id, r.kind, r.target_id, r.token, now())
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
	const input = await body(c, settings.extend({ kind: z.enum(["track", "pack"]), targetId: z.string() }));
	const userId = c.get("userId");
	const table = input.kind === "track" ? "tracks" : "packs";
	const owns = await c.env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND user_id = ?`).bind(input.targetId, userId).first();
	if (!owns) fail(404, "not_found", `${input.kind === "track" ? "Track" : "Collection"} not found.`);
	// Reuse the existing live link for the same target.
	const existing = await c.env.DB.prepare(
		"SELECT * FROM shares WHERE user_id = ? AND kind = ? AND target_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC",
	)
		.bind(userId, input.kind, input.targetId, now())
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
	};
	const row = await applySettings(base, input);
	await c.env.DB.prepare(
		"INSERT INTO shares (token, user_id, kind, target_id, created_at, expires_at, password_hash, allow_download, allow_comments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(row.token, row.user_id, row.kind, row.target_id, row.created_at, row.expires_at, row.password_hash, row.allow_download, row.allow_comments)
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
	// "Stop sharing" means the song: every link to it goes.
	await c.env.DB.prepare(
		`UPDATE shares SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL
		   AND (kind, target_id) IN (SELECT kind, target_id FROM shares WHERE token = ?3 AND user_id = ?2)`,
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

export type ResolvedShare = { state: "ok"; share: PublicShare; key: string } | { state: "locked" } | null;

/** Resolve a share token into public data (no auth). `key` unlocks password-protected links. */
export async function resolveShare(env: Env, origin: string, token: string, key?: string | null): Promise<ResolvedShare> {
	const s = await liveShare(env, token);
	if (!s) return null;
	if (!(await hasAccess(env, s, key))) return { state: "locked" };
	const owner = await env.DB.prepare("SELECT display_name FROM users WHERE id = ?").bind(s.user_id).first<{ display_name: string }>();
	const ctx = { env, origin };
	let title: string;
	let trackIds: string[];
	if (s.kind === "track") {
		trackIds = [s.target_id];
		title = "";
	} else {
		const [pack] = await loadPacks(ctx, s.user_id, s.target_id);
		if (!pack) return null;
		title = pack.name;
		trackIds = pack.trackIds;
	}
	const all = await loadTracks(ctx, s.user_id);
	const byId = new Map(all.map((t) => [t.id, t]));
	const tracks = trackIds.map((id) => byId.get(id)).filter((t) => t?.currentVersion);
	if (!tracks.length) return null;
	if (s.kind === "track") title = tracks[0]!.title;
	const keys = new Map<string, string>();
	if (s.allow_download) {
		const { results } = await env.DB.prepare(
			"SELECT id, r2_key FROM track_versions WHERE id IN (SELECT value FROM json_each(?))",
		)
			.bind(JSON.stringify(tracks.map((t) => t!.currentVersion!.id)))
			.all<{ id: string; r2_key: string }>();
		for (const r of results) keys.set(r.id, r.r2_key);
	}
	return {
		state: "ok",
		key: s.password_hash ? await accessKey(env, s) : "",
		share: {
			kind: s.kind,
			title,
			ownerName: owner?.display_name ?? "",
			allowComments: s.allow_comments !== 0,
			tracks: await Promise.all(
				tracks.map(async (t) => {
					const v = t!.currentVersion!;
					const r2 = keys.get(v.id);
					return {
						id: t!.id,
						title: t!.title,
						durationMs: v.durationMs,
						peaks: v.peaks,
						coverUrl: t!.coverUrl,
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

/** A listener leaves a timestamped comment; it lands in the owner's notes as a comment. */
publicShares.post("/:token/comments", async (c) => {
	const input = await body(
		c,
		z.object({
			trackId: z.string(),
			atMs: z.number().int().min(0),
			endMs: z.number().int().min(0).nullable().optional(),
			name: z.string().trim().min(1).max(60),
			body: z.string().trim().min(1).max(1000),
		}),
	);
	const s = await liveShare(c.env, c.req.param("token"));
	if (!s) fail(404, "not_found", "This link is no longer available.");
	if (!(await hasAccess(c.env, s, c.req.header("x-share-key")))) fail(401, "password_required", "This link needs a password.");
	if (!s.allow_comments) fail(403, "comments_off", "Comments are turned off for this link.");
	const inShare =
		s.kind === "track"
			? s.target_id === input.trackId
			: !!(await c.env.DB.prepare("SELECT 1 FROM pack_tracks WHERE pack_id = ? AND track_id = ?").bind(s.target_id, input.trackId).first());
	if (!inShare) fail(404, "not_found", "Track not found.");
	// Keep a public form from flooding someone's notes.
	const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM notes WHERE share_token = ? AND created_at > ?")
		.bind(s.token, now() - 3600_000)
		.first<{ n: number }>();
	if ((recent?.n ?? 0) >= 60) fail(429, "slow_down", "Too many comments. Try again later.");
	const t = await c.env.DB.prepare("SELECT current_version_id FROM tracks WHERE id = ?").bind(input.trackId).first<{ current_version_id: string | null }>();
	const end = input.endMs != null && input.endMs > input.atMs ? input.endMs : null;
	await c.env.DB.prepare(
		"INSERT INTO notes (id, track_id, version_id, user_id, kind, at_ms, end_ms, body, author_name, share_token, created_at) VALUES (?, ?, ?, ?, 'comment', ?, ?, ?, ?, ?, ?)",
	)
		.bind(newId(), input.trackId, t?.current_version_id ?? null, s.user_id, input.atMs, end, input.body, input.name, s.token, now())
		.run();
	c.executionCtx.waitUntil(hubFor(c.executionCtx, s.user_id).notify("", "notes"));
	return c.json({ ok: true }, 201);
});
