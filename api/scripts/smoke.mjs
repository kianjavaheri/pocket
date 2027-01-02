// End-to-end smoke test against a running API.
// Usage: node scripts/smoke.mjs [baseUrl]   (default http://localhost:8788)
// Creates a throwaway account, exercises every route, then deletes what it made.

const BASE = process.argv[2] ?? "http://localhost:8788";
let token = "";
let passed = 0;

function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}

async function api(method, path, body, headers = {}) {
	const init = { method, headers: { ...headers } };
	if (token) init.headers.authorization = `Bearer ${token}`;
	if (body instanceof Uint8Array) init.body = body;
	else if (body !== undefined) {
		init.body = JSON.stringify(body);
		init.headers["content-type"] = "application/json";
	}
	const res = await fetch(BASE + path, init);
	const text = await res.text();
	let json = null;
	try {
		json = text ? JSON.parse(text) : null;
	} catch {}
	return { status: res.status, json, text, headers: res.headers };
}

/** Build a PCM WAV of `seconds` of a sine wave (16-bit stereo 44.1k). */
function wav(seconds) {
	const rate = 44100, ch = 2, n = rate * seconds, dataLen = n * ch * 2;
	const buf = new Uint8Array(44 + dataLen);
	const dv = new DataView(buf.buffer);
	const str = (o, s) => [...s].forEach((c, i) => (buf[o + i] = c.charCodeAt(0)));
	str(0, "RIFF"); dv.setUint32(4, 36 + dataLen, true); str(8, "WAVEfmt ");
	dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true);
	dv.setUint32(24, rate, true); dv.setUint32(28, rate * ch * 2, true); dv.setUint16(32, ch * 2, true);
	dv.setUint16(34, 16, true); str(36, "data"); dv.setUint32(40, dataLen, true);
	for (let i = 0; i < n; i++) {
		const v = Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * 8000);
		dv.setInt16(44 + i * 4, v, true);
		dv.setInt16(46 + i * 4, v, true);
	}
	return buf;
}

async function upload(filename, bytes, extra = {}) {
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", ...extra });
	assert(init.status === 201, `create upload ${init.status} ${init.text}`);
	const { versionId, partSize, partCount } = init.json;
	const parts = [];
	for (let i = 0; i < partCount; i++) {
		const chunk = bytes.subarray(i * partSize, (i + 1) * partSize);
		const r = await api("PUT", `/api/uploads/${versionId}/parts/${i + 1}`, chunk, { "content-type": "application/octet-stream" });
		assert(r.status === 200 && r.json.etag, `part ${i + 1}: ${r.status} ${r.text}`);
		parts.push(r.json);
	}
	const peaks = Array.from({ length: 200 }, (_, i) => Math.abs(Math.sin(i / 10)));
	const done = await api("POST", `/api/uploads/${versionId}/complete`, { parts, durationMs: 12345, peaks });
	assert(done.status === 200, `complete: ${done.status} ${done.text}`);
	return { ...init.json, track: done.json };
}

const email = `smoke+${Date.now()}@example.com`;

// --- auth
let r = await api("GET", "/api/library");
assert(r.status === 401, "library requires auth");
r = await api("POST", "/api/auth/signup", { email, password: "short" });
assert(r.status === 400, "rejects short password");
r = await api("POST", "/api/auth/signup", { email, password: "correct horse battery", displayName: "Smoke" });
assert(r.status === 201 && r.json.token, `signup ${r.status} ${r.text}`);
r = await api("POST", "/api/auth/login", { email, password: "wrong password!" });
assert(r.status === 401, "bad password rejected");
r = await api("POST", "/api/auth/login", { email, password: "correct horse battery", deviceName: "smoke" });
assert(r.status === 200, "login");
token = r.json.token;
r = await api("GET", "/api/me");
assert(r.json.displayName === "Smoke", "me");

// --- upload: 40 MB file → 3 parts at 16 MiB
const big = wav(240);
const a = await upload("Night Drive.wav", big);
assert(a.isNewTrack && a.versionNumber === 1 && a.partCount === 3, "first upload is v1, multipart");
assert(a.track.currentVersion.sizeBytes === big.length, "size recorded");
assert(a.track.currentVersion.peaks.length === 200, "peaks stored");

// re-export with same name → v2 of same track
const b = await upload("night drive v2.wav", wav(3));
assert(!b.isNewTrack && b.trackId === a.trackId && b.versionNumber === 2, "re-export becomes v2");
assert(b.track.versionCount === 2, "version count 2");

const c = await upload("Other Song.wav", wav(2));
assert(c.isNewTrack, "different title → new track");

// --- streaming with Range
const url = b.track.currentVersion.url;
r = await fetch(url, { headers: { range: "bytes=0-99" } });
assert(r.status === 206 && (await r.arrayBuffer()).byteLength === 100, "range request 206");
assert(r.headers.get("content-range")?.startsWith("bytes 0-99/"), "content-range");
r = await fetch(url.replace(/sig=[^&]+/, "sig=bad"));
assert(r.status === 403, "bad signature rejected");

// --- versions
r = await api("GET", `/api/tracks/${a.trackId}/versions`);
assert(r.json.length === 2 && r.json[0].versionNumber === 2, "versions list");
r = await api("POST", `/api/tracks/${a.trackId}/current`, { versionId: a.versionId });
assert(r.json.currentVersion.versionNumber === 1, "switch current version");

// --- tags
r = await api("POST", "/api/tags", { name: "Jazz", color: "#8B7CF6" });
assert(r.status === 201, "create tag");
const tagId = r.json.id;
r = await api("PATCH", `/api/tracks/${a.trackId}`, { tagIds: [tagId], title: "Night Drive" });
assert(r.json.tagIds[0] === tagId, "tag track");

// --- packs
r = await api("POST", "/api/packs", { name: "Beat Tape", trackIds: [a.trackId, c.trackId] });
assert(r.status === 201 && r.json.trackIds.length === 2, "create pack");
const packId = r.json.id;

// --- notes
r = await api("POST", "/api/notes", { trackId: a.trackId, versionId: a.versionId, atMs: 42000, body: "kick too loud" });
assert(r.status === 201, "create note");
r = await api("GET", `/api/notes?trackId=${a.trackId}`);
assert(r.json.length === 1 && r.json[0].atMs === 42000, "list notes");
r = await api("PATCH", `/api/notes/${r.json[0].id}`, { body: "kick still too loud" });
assert(r.status === 200 && r.json.body === "kick still too loud", "edit note");

// --- cover
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));
r = await api("PUT", `/api/tracks/${c.trackId}/cover`, png, { "content-type": "image/png" });
assert(r.status === 200 && r.json.coverUrl, "upload cover");
r = await fetch(r.json.coverUrl);
assert(r.status === 200 && r.headers.get("content-type") === "image/png", "fetch cover");

// --- library
r = await api("GET", "/api/library");
assert(r.json.tracks.length === 2 && r.json.tags.length === 1 && r.json.packs.length === 1, "library contents");

// --- shares
r = await api("POST", "/api/shares", { kind: "pack", targetId: packId });
assert(r.status === 201 && r.json.url.includes("/s/"), "create share");
const share = r.json;
const anon = token;
token = "";
r = await api("GET", `/api/public/shares/${share.token}`);
assert(r.status === 200 && r.json.tracks.length === 2 && r.json.title === "Beat Tape", "public share json");
r = await fetch(share.url);
assert(r.status === 200 && (await r.text()).includes("Beat Tape"), "share page html");
assert((await api("PUT", `/api/packs/${packId}/cover`, png, { "content-type": "image/png" })).status === 401, "a collection's cover: only its owner");
token = anon;
// A collection's own picture, on its link too.
r = await api("PUT", `/api/packs/${packId}/cover`, png, { "content-type": "image/png" });
assert(r.status === 200 && r.json.coverUrl && r.json.trackIds.length === 2, "collection cover");
const picture = r.json.coverUrl;
assert((await fetch(picture)).headers.get("content-type") === "image/png", "fetch collection cover");
r = await api("PATCH", `/api/packs/${packId}`, { name: "Beat Tape" });
assert(r.json.coverUrl, "it stays when something else changes");
r = await api("GET", `/api/public/shares/${share.token}`);
assert(r.json.coverUrl, "collection cover on its link");
assert(/<img class="art" id="art"/.test(await (await fetch(share.url)).text()), "and on the page");
r = await api("DELETE", `/api/packs/${packId}/cover`);
assert(r.status === 200 && r.json.coverUrl === null, "remove collection cover");
await new Promise((ok) => setTimeout(ok, 300));
assert((await fetch(picture)).status === 404, "its file is gone too");
r = await api("DELETE", `/api/shares/${share.token}`);
token = "";
r = await api("GET", `/api/public/shares/${share.token}`);
assert(r.status === 404, "revoked share 404");
token = anon;

// --- cancelled upload
r = await api("POST", "/api/uploads", { filename: "Abandoned.wav", sizeBytes: 1000, mime: "audio/wav" });
r = await api("DELETE", `/api/uploads/${r.json.versionId}`);
assert(r.status === 204, "cancel upload");

// --- deletes
r = await api("DELETE", `/api/tracks/${a.trackId}/versions/${b.versionId}`);
assert(r.json.versionCount === 1, "delete version");
for (const id of [a.trackId, c.trackId]) assert((await api("DELETE", `/api/tracks/${id}`)).status === 204, "delete track");
r = await api("GET", "/api/library");
assert(r.json.tracks.length === 0, "library empty after delete");
assert(r.json.packs[0].trackIds.length === 0, "pack emptied by cascade");
await api("DELETE", `/api/packs/${packId}`);
r = await api("POST", "/api/me/logout");
assert(r.status === 204, "logout");
r = await api("GET", "/api/me");
assert(r.status === 401, "token revoked after logout");

console.log(`✔ ${passed} checks passed against ${BASE}`);
