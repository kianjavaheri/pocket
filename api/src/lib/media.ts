import { hmac, safeEqual } from "./crypto.ts";

// Signed, expiring media URLs. R2 object keys are immutable (every upload gets a fresh
// key), so responses can be cached aggressively. Expiry is bucketed into 6h windows so the
// same object yields the same URL for a while, which keeps client/HTTP caches effective.

const WINDOW = 6 * 3600_000;

export function mediaExpiry(now = Date.now()): number {
	return (Math.floor(now / WINDOW) + 2) * WINDOW;
}

export async function signMediaUrl(origin: string, secret: string, key: string, exp = mediaExpiry()): Promise<string> {
	const sig = await hmac(secret, `${key}:${exp}`);
	return `${origin}/api/media/${key}?exp=${exp}&sig=${sig}`;
}

export async function verifyMediaSig(secret: string, key: string, exp: string | undefined, sig: string | undefined): Promise<boolean> {
	if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
	return safeEqual(await hmac(secret, `${key}:${exp}`), sig);
}

/** Serve an R2 object with HTTP Range support (needed for seeking in audio players). */
export async function serveObject(bucket: R2Bucket, key: string, req: Request): Promise<Response> {
	const rangeHeader = req.headers.get("range");
	const obj = await bucket.get(key, rangeHeader ? { range: req.headers } : {});
	if (!obj) return new Response("Not found", { status: 404 });

	const headers = new Headers();
	obj.writeHttpMetadata(headers);
	headers.set("etag", obj.httpEtag);
	headers.set("accept-ranges", "bytes");
	headers.set("cache-control", "private, max-age=86400, immutable");
	headers.set("access-control-allow-origin", "*");
	headers.set("access-control-expose-headers", "content-length, content-range, accept-ranges");

	const from = /^bytes=(\d+)-/.exec(rangeHeader ?? "");
	if (from && Number(from[1]) >= obj.size) {
		headers.set("content-range", `bytes */${obj.size}`);
		return new Response(null, { status: 416, headers });
	}
	if (!("body" in obj)) return new Response(null, { status: 304, headers });

	const range = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
	if (rangeHeader && range) {
		let offset = range.offset ?? 0;
		let length = range.length ?? obj.size - offset;
		if (range.suffix !== undefined) {
			length = Math.min(range.suffix, obj.size);
			offset = obj.size - length;
		}
		headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
		headers.set("content-length", String(length));
		return new Response(obj.body, { status: 206, headers });
	}
	headers.set("content-length", String(obj.size));
	return new Response(obj.body, { status: 200, headers });
}
