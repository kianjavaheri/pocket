import { getCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { createRouter, originOf } from "./context.ts";
import { home, landingMedia } from "./landing.ts";
import { hubFor } from "./live.ts";
import { serveObject, verifyMediaSig } from "./lib/media.ts";
import { type SongTags, taggedDownload } from "./lib/tags.ts";
import { auth, me, requireAuth, userForToken } from "./routes/auth.ts";
import { deviceSongs, notes, packs, tags } from "./routes/collections.ts";
import { folders } from "./routes/folders.ts";
import { projectFiles, projects } from "./routes/projects.ts";
import { publicShares, resolveShare, shares, unlockShare } from "./routes/shares.ts";
import { library, tracks, uploads } from "./routes/tracks.ts";
import { trash } from "./routes/trash.ts";
import { renderSharePage } from "./sharePage.ts";

const app = createRouter();

// Bearer tokens (not cookies) authenticate the API, so a permissive CORS policy is safe and
// lets the web app, Tauri desktop shells and local dev servers all talk to it.
app.use(
	"/api/*",
	cors({
		origin: "*",
		allowHeaders: ["authorization", "content-type", "range", "x-pocket-client", "x-pocket-knows"],
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		exposeHeaders: ["content-length", "content-range"],
		maxAge: 86400,
	}),
);

app.get("/", home);
app.get("/landing/media/*", landingMedia);

app.get("/api/health", (c) => c.json({ ok: true }));

// Public
app.route("/api/auth", auth);
app.route("/api/public/shares", publicShares);

app.get("/api/media/*", async (c) => {
	const key = decodeURIComponent(c.req.path.slice("/api/media/".length));
	if (!(await verifyMediaSig(c.env.MEDIA_SECRET, key, c.req.query("exp"), c.req.query("sig")))) {
		return c.json({ error: "forbidden", message: "Link expired or invalid." }, 403);
	}
	// Downloads: save under the original file name instead of playing inline, with the song's
	// details (title, artist, cover…) written into the file. Streaming (ranged) requests get the file as stored.
	const dl = c.req.query("dl");
	const tagged = dl && !c.req.header("range") ? await downloadWithTags(c.env, key) : null;
	const res = tagged ?? (await serveObject(c.env.BUCKET, key, c.req.raw));
	if (dl && res.ok) {
		const name = dl.replace(/["\\\r\n]/g, "").slice(0, 200) || "audio";
		res.headers.set("content-disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
	}
	return res;
});

/** Audio keys look like u/<user>/a/<track>/<version>.<ext>; the version says which song it belongs to now. */
async function downloadWithTags(env: Env, key: string): Promise<Response | null> {
	const versionId = key.match(/^u\/[^/]+\/a\/[^/]+\/([^/.]+)\.[a-z0-9]+$/i)?.[1];
	if (!versionId) return null;
	const t = await env.DB.prepare(
		"SELECT t.title, t.artist, t.album, t.genre, t.year, t.cover_key, v.mime FROM track_versions v JOIN tracks t ON t.id = v.track_id WHERE v.id = ? AND v.r2_key = ?",
	)
		.bind(versionId, key)
		.first<{ title: string; artist: string | null; album: string | null; genre: string | null; year: number | null; cover_key: string | null; mime: string }>();
	if (!t) return null;
	let cover: SongTags["cover"] = null;
	const ext = t.cover_key?.split(".").pop()?.toLowerCase();
	// Car stereos and most players only read JPEG and PNG artwork.
	if (t.cover_key && (ext === "jpg" || ext === "jpeg" || ext === "png")) {
		const img = await env.BUCKET.get(t.cover_key);
		if (img) cover = { mime: ext === "png" ? "image/png" : "image/jpeg", data: new Uint8Array(await img.arrayBuffer()) };
	}
	const headers = new Headers({
		"content-type": t.mime || "application/octet-stream",
		"cache-control": "private, no-store",
		"access-control-allow-origin": "*",
		"access-control-expose-headers": "content-length, content-disposition",
	});
	try {
		return await taggedDownload(env.BUCKET, key, { title: t.title, artist: t.artist, album: t.album, genre: t.genre, year: t.year, cover }, headers);
	} catch {
		return null;
	}
}

// Share pages. Password-protected links remember the visitor with a per-link cookie.
const shareCookie = (token: string) => `ps_${token}`;

app.get("/s/:token", async (c) => {
	const token = c.req.param("token");
	const r = await resolveShare(c.env, originOf(c.req.raw), token, getCookie(c, shareCookie(token)));
	if (r?.state === "locked") return c.html(renderSharePage({ state: "locked", token, wrong: c.req.query("wrong") === "1" }), 401);
	return c.html(renderSharePage(r ? { state: "ok", share: r.share, key: r.key, token } : { state: "gone" }), r ? 200 : 404);
});

app.post("/s/:token", async (c) => {
	const token = c.req.param("token");
	const form = await c.req.parseBody();
	const key = await unlockShare(c.env, token, String(form.password ?? ""));
	if (key === null) return c.redirect(`/s/${token}?wrong=1`, 303);
	setCookie(c, shareCookie(token), key, { path: `/s/${token}`, httpOnly: true, secure: true, sameSite: "Lax", maxAge: 30 * 24 * 3600 });
	return c.redirect(`/s/${token}`, 303);
});

// Live sync: a WebSocket per open client. Browsers can't set headers on WebSockets, so the session
// token comes in the query string (over TLS; it never leaves the Worker).
app.get("/api/live", async (c) => {
	if (c.req.header("upgrade") !== "websocket") return c.json({ error: "upgrade_required", message: "Expected WebSocket." }, 426);
	const userId = await userForToken(c.env, c.req.query("token") ?? "");
	if (!userId) return c.json({ error: "unauthorized", message: "Sign in required." }, 401);
	const url = new URL(c.req.url);
	url.search = `?client=${encodeURIComponent(c.req.query("client") ?? "")}`;
	return hubFor(c.executionCtx, userId).fetch(new Request(url, c.req.raw));
});

// Authenticated
for (const path of ["/api/me", "/api/library", "/api/tracks", "/api/uploads", "/api/tags", "/api/packs", "/api/device-songs", "/api/folders", "/api/projects", "/api/project-files", "/api/notes", "/api/shares", "/api/trash"]) {
	app.use(path, requireAuth);
	app.use(`${path}/*`, requireAuth);
}
// After any successful change, tell the user's other open clients to resync. Upload chunks and
// pending uploads don't count; finishing an upload does.
app.use("/api/*", async (c, next) => {
	await next();
	const userId = c.get("userId");
	if (!userId || c.req.method === "GET" || c.req.method === "OPTIONS" || c.res.status >= 400) return;
	const path = c.req.path;
	if (path.startsWith("/api/uploads") && !path.endsWith("/complete") && c.req.method !== "DELETE") return;
	// (Folders are asked for when they're opened.)
	if (path === "/api/me/logout" || path === "/api/folders" || path.startsWith("/api/project-files")) return;
	const what = path.split("/")[2] ?? "";
	c.executionCtx.waitUntil(hubFor(c.executionCtx, userId).notify(c.req.header("x-pocket-client") ?? "", what));
});

app.route("/api/me", me);
app.route("/api/library", library);
app.route("/api/tracks", tracks);
app.route("/api/uploads", uploads);
app.route("/api/tags", tags);
app.route("/api/packs", packs);
app.route("/api/device-songs", deviceSongs);
app.route("/api/folders", folders);
app.route("/api/projects", projects);
app.route("/api/project-files", projectFiles);
app.route("/api/notes", notes);
app.route("/api/shares", shares);
app.route("/api/trash", trash);

app.notFound((c) => c.json({ error: "not_found", message: "No such endpoint." }, 404));

app.onError((err, c) => {
	if (err instanceof HTTPException) return err.getResponse();
	console.error(err);
	return c.json({ error: "internal", message: "Something went wrong." }, 500);
});

export { LiveHub } from "./live.ts";
export default app satisfies ExportedHandler<Env>;
