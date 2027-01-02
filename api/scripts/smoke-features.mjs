// Smoke test for status, to-dos/comments, range notes, analysis, dedupe and share-link options.
// Usage: node scripts/smoke-features.mjs [baseUrl]   (default http://localhost:8788)
// Creates a throwaway account and deletes what it made.

const BASE = process.argv[2] ?? "http://localhost:8788";
let token = "";
let passed = 0;

function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}

async function api(method, path, body, headers = {}) {
	const init = { method, headers: { ...headers }, redirect: "manual" };
	if (token && !headers.noauth) init.headers.authorization = `Bearer ${token}`;
	delete init.headers.noauth;
	if (body instanceof Uint8Array || typeof body === "string") init.body = body;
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

const peaksA = Array.from({ length: 200 }, (_, i) => Math.round(Math.abs(Math.sin(i / 7)) * 100) / 100);
const peaksB = peaksA.map((p, i) => (i === 50 ? 0.33 : p));

async function upload(filename, bytes, { durationMs = 60000, peaks = peaksA, analysis = { lufs: -9.5, peakDb: -0.3, bpm: 140, key: "F minor", sampleRate: 44100, channels: 2 } } = {}) {
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav" });
	assert(init.status === 201, `create upload ${init.status} ${init.text}`);
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	assert(part.status === 200, `part ${part.status}`);
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, { parts: [part.json], durationMs, peaks, analysis });
	assert(done.status === 200, `complete ${done.status} ${done.text}`);
	return { init: init.json, track: done.json };
}

const email = `smoke-f-${Date.now()}@example.com`;
let r = await api("POST", "/api/auth/signup", { email, password: "correct horse battery", displayName: "Feature Smoke" });
assert(r.status === 201, `signup ${r.status}`);
token = r.json.token;

// --- status + auto-versioning by filename
const bytes = new Uint8Array(2000).fill(7);
let up = await upload("Night Drive.wav", bytes);
assert(up.track.status === "idea" && up.track.statusAuto, `new track is idea: ${up.track.status}`);
assert(up.track.currentVersion.bpm === 140 && up.track.currentVersion.key === "F minor", "analysis saved");
assert(up.track.currentVersion.lufs === -9.5 && up.track.currentVersion.analyzed, "lufs + analyzed");
const trackId = up.track.id;

up = await upload("Night Drive (Master).wav", new Uint8Array(2000).fill(8), { peaks: peaksB });
assert(up.track.id === trackId && up.track.versionCount === 2, "render word grouped as version");
assert(up.track.status === "wip", `2 versions → wip: ${up.track.status}`);

// identical re-render → dropped
up = await upload("night drive_final.wav", new Uint8Array(2000).fill(8), { peaks: peaksB });
assert(up.track.duplicateOfVersion === 2 && up.track.versionCount === 2, `duplicate dropped: ${JSON.stringify(up.track.duplicateOfVersion)}`);

// same size + peaks but different audio → kept
up = await upload("Night Drive v3.wav", new Uint8Array(2000).fill(9), { peaks: peaksB, analysis: { lufs: -8.1, peakDb: 0 } });
assert(!up.track.duplicateOfVersion && up.track.versionCount === 3, "changed audio kept");

// manual status sticks; Done + new version → Refining
r = await api("PATCH", `/api/tracks/${trackId}`, { status: "done" });
assert(r.json.status === "done" && !r.json.statusAuto, "manual done");
up = await upload("Night Drive v4.wav", new Uint8Array(2100).fill(9));
assert(up.track.status === "refining", `done + new version → refining: ${up.track.status}`);
// no status at all: stays that way through a new version, and older apps see one they know
{
	const mine = await upload("Not Mine.wav", new Uint8Array(2000).fill(31));
	const id = mine.track.id;
	const ask = (method, path, body) =>
		fetch(BASE + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-pocket-knows": "no-status" }, body: body && JSON.stringify(body) }).then((x) => x.json());
	let t = await ask("PATCH", `/api/tracks/${id}`, { status: "none" });
	assert(t.status === "none" && !t.statusAuto, `no status: ${t.status}`);
	await upload("Not Mine v2.mp3", new Uint8Array(2100).fill(31));
	t = await ask("GET", `/api/tracks/${id}`);
	assert(t.status === "none" && t.versionCount === 2, `no status after a new version: ${t.status}`);
	assert(t.latestFile === "Not Mine v2.mp3", `newest file: ${t.latestFile}`);
	assert(t.files?.length === 2 && t.files.includes("Not Mine v2.mp3"), `all its files: ${t.files}`);
	assert((await api("GET", `/api/tracks/${id}`)).json.status === "idea", "older apps get a status they know");
	t = await ask("PATCH", `/api/tracks/${id}`, { status: "auto" });
	assert(t.status === "wip" && t.statusAuto, `automatic again: ${t.status}`);
	await api("DELETE", `/api/tracks/${id}?forever=1`);
}
r = await api("PATCH", `/api/tracks/${trackId}`, { status: "auto" });
assert(r.json.statusAuto && r.json.status === "refining", `auto with 4 versions → refining: ${r.json.status}`);

// one export, but as long as a song; and one whose length is only known later
up = await upload("Long One.wav", new Uint8Array(2000).fill(21), { durationMs: 180000 });
assert(up.track.status === "refining" && up.track.statusAuto, `long song: ${up.track.status}`);
await api("DELETE", `/api/tracks/${up.track.id}?forever=1`);
up = await upload("Halfway.wav", new Uint8Array(2000).fill(22), { durationMs: 90000 });
assert(up.track.status === "wip", `half a song: ${up.track.status}`);
await api("DELETE", `/api/tracks/${up.track.id}?forever=1`);
up = { track: r.json };

// manual bpm/key: pinned, survives analysis, carries to the next version
const v4 = up.track.currentVersion.id;
r = await api("PATCH", `/api/tracks/${trackId}/versions/${v4}`, { bpm: 72, key: "A minor" });
assert(r.json.bpm === 72 && r.json.bpmManual && r.json.key === "A minor", "manual bpm/key");
r = await api("PATCH", `/api/tracks/${trackId}/versions/${v4}`, { analysis: { bpm: 144, key: "C major", lufs: -10 } });
assert(r.json.bpm === 72 && r.json.key === "A minor" && r.json.lufs === -10, "analysis doesn't override manual");
up = await upload("Night Drive v5.wav", new Uint8Array(2200).fill(3), { analysis: { bpm: 144, key: "C major", lufs: -11 } });
assert(up.track.currentVersion.bpm === 72 && up.track.currentVersion.bpmManual, "manual bpm carried to new version");
r = await api("PATCH", `/api/tracks/${trackId}/versions/${up.track.currentVersion.id}`, { bpm: null });
assert(r.json.bpm === null && !r.json.bpmManual && !r.json.analyzed, "clearing manual bpm re-arms detection");
r = await api("PATCH", `/api/tracks/${trackId}/versions/${up.track.currentVersion.id}`, { analysis: { bpm: 200, key: "C major", lufs: -11 } });
assert(r.json.bpm === 100, "measured as 200 is a 100 song");

// --- general notes: text and bullet points apart, older apps still work
const gen = async (patch) => { const x = (await api("PATCH", `/api/tracks/${trackId}`, patch)).json; return [x.notesText, x.notesBullets, x.notesStyle, x.notes].join("|"); };
let g = await gen({ notesText: "words" });
assert(g === "words||text|words", `text: ${g}`);
g = await gen({ notesStyle: "list", notesBullets: "- a" });
assert(g === "words|- a|list|- a", `points beside it: ${g}`);
g = await gen({ notes: "- b" });
assert(g === "words|- b|list|- b", `older app edits what's showing: ${g}`);
g = await gen({ notes: "- b", notesStyle: "text" });
assert(g === "words|- b|text|words", `older app switching replaces nothing: ${g}`);

// --- notes: kinds, ranges, done, to-do list
r = await api("POST", "/api/notes", { trackId, atMs: 30000, body: "kick too loud", kind: "todo" });
assert(r.json.kind === "todo", "marked as a to-do");
const todo = r.json;
r = await api("POST", "/api/notes", { trackId, atMs: 45000, body: "snare needs work" });
assert(r.json.kind === "comment", "a plain note unless marked");
r = await api("POST", "/api/notes", { trackId, atMs: 60000, endMs: 75000, body: "too busy here", kind: "todo" });
assert(r.json.endMs === 75000, "range note");
const range = r.json;
r = await api("POST", "/api/notes", { trackId, atMs: 10000, endMs: 5000, body: "bad range", kind: "todo" });
assert(r.json.endMs === null, "end before start ignored");
r = await api("GET", "/api/notes?kind=todo");
assert(r.json.length === 3 && r.json.every((n) => n.kind === "todo"), `todo list: ${r.json.length}`);
r = await api("PATCH", `/api/notes/${todo.id}`, { done: true });
assert(r.json.doneAt && r.json.doneVersionId, "done records version");
r = await api("PATCH", `/api/notes/${todo.id}`, { done: false });
assert(r.json.doneAt === null, "undone");
r = await api("PATCH", `/api/notes/${range.id}`, { kind: "comment", endMs: null });
assert(r.json.kind === "comment" && r.json.endMs === null, "flip kind + clear range");
r = await api("GET", "/api/notes");
assert(r.status === 400, "notes needs a filter");

// --- shares: options, password, comments, download
r = await api("POST", "/api/shares", { kind: "track", targetId: trackId });
assert(r.status === 201 && r.json.allowComments && !r.json.allowDownload && !r.json.hasPassword, "share defaults");
const share = r.json;
const tok = share.token;
r = await api("GET", `/api/public/shares/${tok}`, undefined, { noauth: true });
assert(r.status === 200 && r.json.tracks[0].downloadUrl === null && r.json.allowComments, "public share, no download");
r = await api("POST", `/api/public/shares/${tok}/comments`, { trackId, atMs: 12000, name: "Artist", body: "this goes hard" }, { noauth: true });
assert(r.status === 201, `listener comment ${r.status} ${r.text}`);
r = await api("GET", `/api/notes?trackId=${trackId}`);
const listener = r.json.find((n) => n.authorName === "Artist");
assert(listener && listener.kind === "comment", "listener comment lands as comment");

r = await api("PATCH", `/api/shares/${tok}`, { allowDownload: true, password: "hunter2", allowComments: false });
assert(r.json.allowDownload && r.json.hasPassword && !r.json.allowComments, "settings saved");
r = await api("GET", `/api/public/shares/${tok}`, undefined, { noauth: true });
assert(r.status === 401, "locked without key");
r = await api("GET", `/s/${tok}`, undefined, { noauth: true });
assert(r.status === 401 && r.text.includes('name="password"'), "page shows password form");
r = await api("POST", `/api/public/shares/${tok}/unlock`, { password: "nope" }, { noauth: true });
assert(r.status === 401, "wrong password");
r = await api("POST", `/api/public/shares/${tok}/unlock`, { password: "hunter2" }, { noauth: true });
assert(r.status === 200 && r.json.key, "unlock");
const key = r.json.key;
r = await api("GET", `/api/public/shares/${tok}`, undefined, { noauth: true, "x-share-key": key });
assert(r.status === 200 && r.json.tracks[0].downloadUrl, "unlocked share has download");
const dl = await fetch(r.json.tracks[0].downloadUrl);
assert(dl.status === 200 && (dl.headers.get("content-disposition") ?? "").startsWith("attachment"), "download disposition");
r = await api("POST", `/api/public/shares/${tok}/comments`, { trackId, atMs: 1, name: "X", body: "y" }, { noauth: true, "x-share-key": key });
assert(r.status === 403, "comments off");

// page form unlock sets a cookie
r = await api("POST", `/s/${tok}`, "password=hunter2", { noauth: true, "content-type": "application/x-www-form-urlencoded" });
assert(r.status === 303, `form unlock redirects: ${r.status}`);
const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
r = await api("GET", `/s/${tok}`, undefined, { noauth: true, cookie });
assert(r.status === 200 && r.text.includes("Night Drive"), "cookie unlocks page");
r = await api("POST", `/s/${tok}`, "password=bad", { noauth: true, "content-type": "application/x-www-form-urlencoded" });
assert(r.status === 303 && (r.headers.get("location") ?? "").includes("wrong=1"), "wrong form password");

// changing the password invalidates old keys
await api("PATCH", `/api/shares/${tok}`, { password: "new-pass" });
r = await api("GET", `/api/public/shares/${tok}`, undefined, { noauth: true, "x-share-key": key });
assert(r.status === 401, "old key rejected after password change");

// expiry: an expired link is gone, and a new POST makes a fresh one
await api("PATCH", `/api/shares/${tok}`, { expiresInMs: 60000, password: null });
r = await api("GET", "/api/shares");
assert(r.json[0].expiresAt > Date.now(), "expiry set");

// --- who produced it: its own field, apart from the artist
r = await api("GET", `/api/tracks/${trackId}`);
assert(r.json.producer === null, "no producer to begin with");
r = await api("PATCH", `/api/tracks/${trackId}`, { artist: "Someone", producer: " Kian, Jared " });
assert(r.json.producer === "Kian, Jared" && r.json.artist === "Someone", `producer ${r.text}`);
r = await api("GET", "/api/library");
assert(r.json.tracks.find((t) => t.id === trackId)?.producer === "Kian, Jared", "producer in the library");
const other = (await upload("quite another tune.wav", new Uint8Array(5000).fill(9), { peaks: peaksB })).track;
r = await api("PATCH", `/api/tracks/${trackId}`, { producer: "" });
assert(r.json.producer === null && r.json.artist === "Someone", "producer cleared");
await api("PATCH", `/api/tracks/${other.id}`, { producer: "Jared" });
r = await api("PATCH", `/api/tracks/${other.id}`, { versionOf: trackId });
assert(r.json.id === trackId && r.json.producer === "Jared", "a merged song brings its producer along");

// --- vocals and samples; a note can go along to another version of its song
r = await api("PATCH", `/api/tracks/${trackId}`, { vocalist: " Nova, Remy ", samples: "Break from an old record\nRhodes loop" });
assert(r.json.vocalist === "Nova, Remy" && r.json.samples === "Break from an old record\nRhodes loop", `vocals and samples ${r.text}`);
r = await api("PATCH", `/api/tracks/${trackId}`, { vocalist: "" });
assert(r.json.vocalist === null && r.json.samples, "vocalist cleared, samples stay");

// Favorites: when it was starred, and the song stays where it is in the library.
const beforeStar = (await api("GET", `/api/tracks/${trackId}`)).json;
assert(beforeStar.favoriteAt === null, "no favorite to begin with");
r = await api("PATCH", `/api/tracks/${trackId}`, { favoriteAt: 1767000000000 });
assert(r.json.favoriteAt === 1767000000000 && r.json.updatedAt === beforeStar.updatedAt, `starred ${r.text}`);
assert((await api("GET", "/api/library")).json.tracks.find((t) => t.id === trackId).favoriteAt === 1767000000000, "also in the library");
r = await api("PATCH", `/api/tracks/${trackId}`, { title: beforeStar.title });
assert(r.json.favoriteAt === 1767000000000, "another change leaves it");
assert((await api("PATCH", `/api/tracks/${trackId}`, { favoriteAt: "yes" })).status === 400, "only a time");
r = await api("PATCH", `/api/tracks/${trackId}`, { favoriteAt: null });
assert(r.json.favoriteAt === null, "and off again");
r = await api("PATCH", `/api/tracks/${trackId}`, { samples: "x".repeat(2001) });
assert(r.status === 400, "samples have a limit");
const [va, vb] = (await api("GET", `/api/tracks/${trackId}/versions`)).json.map((v) => v.id);
const moving = await api("POST", "/api/notes", { trackId, body: "too loud here", atMs: 1200, versionId: va });
assert(moving.status === 201 && moving.json.versionId === va, `note on a version ${moving.text}`);
r = await api("PATCH", `/api/notes/${moving.json.id}`, { versionId: vb, atMs: 700 });
assert(r.json.versionId === vb && r.json.atMs === 700, `note moved ${r.text}`);
const strange = (await upload("a passing tune.wav", new Uint8Array(5000).fill(13), { peaks: peaksB })).track;
r = await api("PATCH", `/api/notes/${moving.json.id}`, { versionId: strange.currentVersion.id });
assert(r.status === 400 && r.json.error === "bad_version", `not to another song's version ${r.text}`);
await api("DELETE", `/api/notes/${moving.json.id}`);
await api("DELETE", `/api/tracks/${strange.id}`);

// --- changing your name changes it on your songs, and only there
r = await api("GET", "/api/me");
const oldName = r.json.displayName;
const third = (await upload("a third tune.wav", new Uint8Array(5000).fill(11), { peaks: peaksB })).track;
await api("PATCH", `/api/tracks/${trackId}`, { producer: `Jared, ${oldName.toUpperCase()}` });
await api("PATCH", `/api/tracks/${third.id}`, { producer: `${oldName} Jr`, vocalist: `Mia, ${oldName}` });
const binned = (await upload("a fourth tune.wav", new Uint8Array(5000).fill(12), { peaks: peaksB })).track;
await api("PATCH", `/api/tracks/${binned.id}`, { producer: oldName });
await api("DELETE", `/api/tracks/${binned.id}`);
r = await api("PATCH", "/api/me", { displayName: "New, Name" });
assert(r.status === 200 && r.json.displayName === "New, Name", `renamed ${r.text}`);
r = await api("GET", "/api/library");
const by = (id) => r.json.tracks.find((t) => t.id === id)?.producer;
assert(by(trackId) === "Jared, New Name", `my songs follow my name: ${by(trackId)}`);
assert(r.json.tracks.find((t) => t.id === third.id)?.vocalist === "Mia, New Name", "also where I'm on the vocals");
assert(by(third.id) === `${oldName} Jr`, "someone with a longer name keeps theirs");
r = await api("POST", `/api/trash/${binned.id}/restore`);
assert(r.json.producer === "New Name", `so do deleted ones: ${r.json.producer}`);
await api("PATCH", "/api/me", { displayName: "jared" });
r = await api("GET", "/api/library");
assert(by(trackId) === "Jared", `nobody listed twice: ${by(trackId)}`);
await api("DELETE", `/api/tracks/${third.id}`);
await api("DELETE", `/api/tracks/${binned.id}`);

// --- flares on a version
{
	const [v] = (await api("GET", `/api/tracks/${trackId}/versions`)).json;
	assert(Array.isArray(v.flares) && !v.flares.length, "no flares to begin with");
	const at = `/api/tracks/${trackId}/versions/${v.id}`;
	r = await api("PATCH", at, { flares: ["vocals", "vocals"], label: null });
	assert(r.json.flares.join() === "vocals", `a flare, once: ${r.text.slice(0, 200)}`);
	r = await api("PATCH", at, { name: "x" });
	assert(r.json.flares.join() === "vocals", "another change leaves it");
	assert((await api("PATCH", at, { flares: ["glitter"] })).status === 400, "only the known ones");
	r = await api("GET", "/api/library");
	assert(r.json.tracks.find((t) => t.id === trackId).currentVersion.flares.join() === "vocals", "also in the library");
	r = await api("PATCH", at, { flares: [], name: null });
	assert(!r.json.flares.length, "and off again");
}

// --- cleanup
r = await api("DELETE", `/api/tracks/${trackId}`);
assert(r.status === 204, "delete track");
r = await api("GET", `/s/${tok}`, undefined, { noauth: true });
assert(r.status === 404, "share gone with track");

console.log(`✔ ${passed} feature checks passed against ${BASE}`);
