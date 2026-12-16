import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { createRouter, originOf } from "./context.ts";
import { hubFor } from "./live.ts";
import { serveObject, verifyMediaSig } from "./lib/media.ts";
import { auth, me, requireAuth, userForToken } from "./routes/auth.ts";
import { notes, packs, tags } from "./routes/collections.ts";
import { publicShares, resolveShare, shares } from "./routes/shares.ts";
import { library, tracks, uploads } from "./routes/tracks.ts";
import { renderSharePage } from "./sharePage.ts";

const app = createRouter();

// Bearer tokens (not cookies) authenticate the API, so a permissive CORS policy is safe and
// lets the web app, Tauri desktop shells and local dev servers all talk to it.
app.use(
	"/api/*",
	cors({
		origin: "*",
		allowHeaders: ["authorization", "content-type", "range", "x-pocket-client"],
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		exposeHeaders: ["content-length", "content-range"],
		maxAge: 86400,
	}),
);

app.get("/api/health", (c) => c.json({ ok: true }));

// Public
app.route("/api/auth", auth);
app.route("/api/public/shares", publicShares);

app.get("/api/media/*", async (c) => {
	const key = decodeURIComponent(c.req.path.slice("/api/media/".length));
	if (!(await verifyMediaSig(c.env.MEDIA_SECRET, key, c.req.query("exp"), c.req.query("sig")))) {
		return c.json({ error: "forbidden", message: "Link expired or invalid." }, 403);
	}
	return serveObject(c.env.BUCKET, key, c.req.raw);
});

app.get("/s/:token", async (c) => {
	const share = await resolveShare(c.env, originOf(c.req.raw), c.req.param("token"));
	return c.html(renderSharePage(share), share ? 200 : 404);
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
for (const path of ["/api/me", "/api/library", "/api/tracks", "/api/uploads", "/api/tags", "/api/packs", "/api/notes", "/api/shares"]) {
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
	if (path === "/api/me/logout") return;
	const what = path.split("/")[2] ?? "";
	c.executionCtx.waitUntil(hubFor(c.executionCtx, userId).notify(c.req.header("x-pocket-client") ?? "", what));
});

app.route("/api/me", me);
app.route("/api/library", library);
app.route("/api/tracks", tracks);
app.route("/api/uploads", uploads);
app.route("/api/tags", tags);
app.route("/api/packs", packs);
app.route("/api/notes", notes);
app.route("/api/shares", shares);

app.notFound((c) => c.json({ error: "not_found", message: "No such endpoint." }, 404));

app.onError((err, c) => {
	if (err instanceof HTTPException) return err.getResponse();
	console.error(err);
	return c.json({ error: "internal", message: "Something went wrong." }, 500);
});

export { LiveHub } from "./live.ts";
export default app satisfies ExportedHandler<Env>;
