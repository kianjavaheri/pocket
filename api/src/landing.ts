import { getCookie } from "hono/cookie";
import type { Context } from "hono";
import { type AppEnv, originOf } from "./context.ts";

/** Set by the web app while someone is signed in (app/src/stores/auth.ts). Only decides which page "/" is. */
const SIGNED_IN = "pocket_app";

/** "/": the app for who's signed in on this browser, the landing page (landing/) for everyone else. */
export async function home(c: Context<AppEnv>): Promise<Response> {
	const app = getCookie(c, SIGNED_IN) === "1";
	const origin = originOf(c.req.raw);
	const page = await c.env.ASSETS.fetch(new Request(new URL(app ? "/" : "/landing/", origin)));
	const headers = new Headers(page.headers);
	headers.delete("etag"); // two pages, one address
	headers.set("cache-control", "no-cache");
	headers.set("vary", "cookie");
	if (app || !page.ok) return new Response(page.body, { status: page.status, headers });
	headers.delete("content-length");
	return new Response((await page.text()).replaceAll("{{origin}}", origin), { headers });
}

/** The landing page's clips. Safari only plays a video from a server that answers for a part of it, which static assets don't. */
export async function landingMedia(c: Context<AppEnv>): Promise<Response> {
	const file = await c.env.ASSETS.fetch(new Request(c.req.url));
	// (An address that isn't a file answers with the app's page.)
	if (!file.ok || file.headers.get("content-type")?.startsWith("text/html")) return c.notFound() as Response;
	const headers = new Headers(file.headers);
	headers.set("cache-control", "public, max-age=3600");
	headers.set("accept-ranges", "bytes");
	const range = c.req.header("range")?.match(/^bytes=(\d*)-(\d*)$/);
	if (!range || (!range[1] && !range[2])) return new Response(file.body, { headers });
	const bytes = await file.arrayBuffer();
	const size = bytes.byteLength;
	const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
	const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
	if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
	headers.set("content-range", `bytes ${start}-${end}/${size}`);
	headers.set("content-length", String(end - start + 1));
	return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}
