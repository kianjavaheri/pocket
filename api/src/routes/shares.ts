import type { PublicShare, Share } from "../../../shared/types.ts";
import { createRouter, fail, now, originOf } from "../context.ts";
import { randomToken } from "../lib/crypto.ts";
import { loadPacks, loadTracks } from "../lib/library.ts";
import { body, z } from "../lib/validate.ts";

type ShareRow = { token: string; user_id: string; kind: "track" | "pack"; target_id: string; created_at: number; revoked_at: number | null };

const shareUrl = (origin: string, token: string) => `${origin}/s/${token}`;
const toShare = (origin: string, s: ShareRow): Share => ({
	token: s.token,
	kind: s.kind,
	targetId: s.target_id,
	url: shareUrl(origin, s.token),
	createdAt: s.created_at,
});

export const shares = createRouter();

shares.get("/", async (c) => {
	const { results } = await c.env.DB.prepare("SELECT * FROM shares WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC")
		.bind(c.get("userId"))
		.all<ShareRow>();
	return c.json(results.map((s) => toShare(originOf(c.req.raw), s)));
});

shares.post("/", async (c) => {
	const input = await body(c, z.object({ kind: z.enum(["track", "pack"]), targetId: z.string() }));
	const userId = c.get("userId");
	const table = input.kind === "track" ? "tracks" : "packs";
	const owns = await c.env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND user_id = ?`).bind(input.targetId, userId).first();
	if (!owns) fail(404, "not_found", `${input.kind === "track" ? "Track" : "Pack"} not found.`);
	// Reuse an existing active link for the same target.
	const existing = await c.env.DB.prepare("SELECT * FROM shares WHERE user_id = ? AND kind = ? AND target_id = ? AND revoked_at IS NULL")
		.bind(userId, input.kind, input.targetId)
		.first<ShareRow>();
	if (existing) return c.json(toShare(originOf(c.req.raw), existing));
	const row: ShareRow = { token: randomToken(12), user_id: userId, kind: input.kind, target_id: input.targetId, created_at: now(), revoked_at: null };
	await c.env.DB.prepare("INSERT INTO shares (token, user_id, kind, target_id, created_at) VALUES (?, ?, ?, ?, ?)")
		.bind(row.token, row.user_id, row.kind, row.target_id, row.created_at)
		.run();
	return c.json(toShare(originOf(c.req.raw), row), 201);
});

shares.delete("/:token", async (c) => {
	await c.env.DB.prepare("UPDATE shares SET revoked_at = ? WHERE token = ? AND user_id = ?").bind(now(), c.req.param("token"), c.get("userId")).run();
	return c.body(null, 204);
});

/** Resolve a share token into public data (no auth). */
export async function resolveShare(env: Env, origin: string, token: string): Promise<PublicShare | null> {
	const s = await env.DB.prepare("SELECT * FROM shares WHERE token = ? AND revoked_at IS NULL").bind(token).first<ShareRow>();
	if (!s) return null;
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
	return {
		kind: s.kind,
		title,
		ownerName: owner?.display_name ?? "",
		tracks: tracks.map((t) => ({
			id: t!.id,
			title: t!.title,
			durationMs: t!.currentVersion!.durationMs,
			peaks: t!.currentVersion!.peaks,
			coverUrl: t!.coverUrl,
			streamUrl: t!.currentVersion!.url,
		})),
	};
}

export const publicShares = createRouter();

publicShares.get("/:token", async (c) => {
	const data = await resolveShare(c.env, originOf(c.req.raw), c.req.param("token"));
	if (!data) fail(404, "not_found", "This link is no longer available.");
	return c.json(data);
});
