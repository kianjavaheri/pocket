// Smoke test for Recently deleted: songs with stems, notes, tags, collections and links come back as
// they were; versions go back to their place; emptying really deletes; app-made note ids are saved once.
// Usage: node scripts/smoke-trash.mjs [baseUrl] [d1-id]   (local only: uses `cf d1 raw --local`)
import { execFileSync } from "node:child_process";
const BASE = process.argv[2] ?? "http://localhost:8788";
const DB = process.argv[3] ?? "71fe079c-8020-4bf8-b58d-569288f3c0f5";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(BASE)) throw new Error("local only");
const sql = (q) => execFileSync("cf", ["d1", "raw", DB, "--local", "--sql", q], { stdio: ["ignore", "pipe", "pipe"] });
let token = "";
let passed = 0;
let failed = 0;
function assert(cond, msg) {
	if (cond) return void passed++;
	failed++;
	console.log(`FAIL: ${msg}`);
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
		json = JSON.parse(text);
	} catch {}
	return { status: res.status, json, text };
}
let seed = 0;
async function upload(filename, extra = {}) {
	const bytes = new Uint8Array(2000 + ++seed).fill(seed % 250);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", ...extra });
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, { parts: [part.json], durationMs: 1000 + seed, peaks: [0, seed / 300, 1], analysis: { bpm: 120.5, key: "A minor", lufs: -9.25 } });
	if (done.status !== 200) throw new Error(`${filename}: ${done.text}`);
	return done.json;
}
const library = async () => (await api("GET", "/api/library")).json;
const trash = async () => (await api("GET", "/api/trash")).json;
const versions = async (id) => (await api("GET", `/api/tracks/${id}/versions`)).json;
const plays = async (url) => (await fetch(url)).status;
// Signed links and the time change; everything else must be the same.
const plain = (x) => JSON.stringify(x, (k, v) => (/url$/i.test(k) || k === "serverTime" ? undefined : v));

let r = await api("POST", "/api/auth/signup", { email: `smoke-t-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Trash Smoke" });
token = r.json.token;
const me = r.json.user.id;
await library();

// A song with everything on it.
const song = await upload("chowa.wav");
await upload("chowa_2.wav");
const drums = await upload("chowa drums.wav");
const other = await upload("other.wav");
const tag = (await api("POST", "/api/tags", { name: "dark", color: "#ff0000" })).json;
await api("PATCH", `/api/tracks/${song.id}`, { tagIds: [tag.id], notes: "l'été \"quoted\" ✓\nline", artist: "Me", status: "mixing" });
await api("PUT", `/api/tracks/${song.id}/cover`, new Uint8Array([1, 2, 3]), { "content-type": "image/png" });
const v1 = (await versions(song.id)).at(-1);
const note = (await api("POST", "/api/notes", { trackId: song.id, versionId: v1.id, atMs: 500, body: "snare down" })).json;
await api("PATCH", `/api/notes/${note.id}`, { done: true });
const pack = (await api("POST", "/api/packs", { name: "Set", trackIds: [other.id, song.id] })).json;
const link = (await api("POST", "/api/shares", { kind: "track", targetId: song.id })).json;
const before = { lib: plain(await library()), versions: plain(await versions(song.id)), notes: plain((await api("GET", `/api/notes?trackId=${song.id}`)).json) };

r = await api("DELETE", `/api/tracks/${song.id}`);
assert(r.status === 204, `delete ${r.status}`);
let lib = await library();
assert(!lib.tracks.some((t) => t.id === song.id || t.id === drums.id), "gone from the library, stems too");
assert((await api("GET", `/api/tracks/${song.id}`)).status === 404 && (await api("GET", `/s/${link.token}`)).status === 404, "song and link are off");
assert(!(await api("GET", "/api/notes?kind=todo")).text.includes("snare"), "its to-dos are gone");
let bin = await trash();
assert(bin.length === 1 && bin[0].id === song.id && bin[0].versionCount === 2 && bin[0].stemCount === 1 && bin[0].sizeBytes > 6000, `listed: ${JSON.stringify(bin)}`);
assert((await plays(bin[0].coverUrl)) === 200, "cover kept");

r = await api("POST", `/api/trash/${song.id}/restore`);
assert(r.status === 200 && r.json.id === song.id, `restore ${r.status} ${r.text.slice(0, 200)}`);
assert(plain(await library()) === before.lib, "library is exactly as before");
assert(plain(await versions(song.id)) === before.versions, "versions are exactly as before");
assert(plain((await api("GET", `/api/notes?trackId=${song.id}`)).json) === before.notes, "notes are exactly as before");
assert((await plays((await versions(song.id))[0].url)) === 200 && (await api("GET", `/s/${link.token}`)).status === 200, "plays, and its link works again");
assert((await trash()).length === 0 && (await api("POST", `/api/trash/${song.id}/restore`)).status === 404, "left the trash");

// Its tag and collection went away meanwhile, and a new song took the name.
await api("DELETE", `/api/tracks/${song.id}`);
await api("DELETE", `/api/tags/${tag.id}`);
await api("DELETE", `/api/packs/${pack.id}`);
const again = await upload("chowa.wav");
assert(again.id !== song.id, "a new export starts a new song");
r = await api("POST", `/api/trash/${song.id}/restore`);
assert(r.status === 200 && r.json.tagIds.length === 0 && r.json.versionCount === 2, `restored without them: ${r.text.slice(0, 200)}`);
await api("DELETE", `/api/tracks/${again.id}?forever=1`);
assert((await trash()).length === 0, "forever skips the trash");

// A version: its number was reused, its note finds it again.
const cur = (await versions(song.id))[0];
const n2 = (await api("POST", "/api/notes", { trackId: song.id, versionId: cur.id, atMs: 1, body: "hats" })).json;
await api("DELETE", `/api/tracks/${song.id}/versions/${cur.id}`);
assert(!(await api("GET", `/api/notes?trackId=${song.id}`)).json.some((n) => n.id === n2.id), "its note goes with it");
bin = await trash();
assert(bin[0].kind === "version" && bin[0].versionNumber === 2 && bin[0].title === "chowa", "version listed");
await upload("chowa_3.wav", { trackId: song.id });
r = await api("POST", `/api/trash/${cur.id}/restore`);
let vs = await versions(song.id);
assert(vs.map((v) => v.versionNumber).join() === "3,2,1" && vs[1].id === cur.id, `numbers by date: ${vs.map((v) => v.versionNumber)}`);
assert(r.json.currentVersion.id === vs[0].id, "the newer export stays current");
assert((await api("GET", `/api/notes?trackId=${song.id}`)).json.find((n) => n.id === n2.id).versionId === cur.id, "note is on its version again");
// The current one comes back as current when nothing newer arrived.
await api("DELETE", `/api/tracks/${song.id}/versions/${vs[0].id}`);
r = await api("POST", `/api/trash/${vs[0].id}/restore`);
assert(r.json.currentVersion.id === vs[0].id && r.json.versionCount === 3, "current again");

// Version first, then the whole song: restoring the version brings the song.
await api("DELETE", `/api/tracks/${song.id}/versions/${vs[2].id}`);
await api("DELETE", `/api/tracks/${song.id}`);
r = await api("POST", `/api/trash/${vs[2].id}/restore`);
assert(r.status === 200 && r.json.versionCount === 3 && (await trash()).length === 0, `song came along: ${r.json?.versionCount}`);
// Song gone for good: the version starts it again.
await api("DELETE", `/api/tracks/${song.id}/versions/${vs[2].id}`);
await api("DELETE", `/api/tracks/${song.id}?forever=1`);
r = await api("POST", `/api/trash/${vs[2].id}/restore`);
assert(r.status === 200 && r.json.title === "chowa" && r.json.versionCount === 1 && (await plays(r.json.currentVersion.url)) === 200, `on its own: ${r.text.slice(0, 150)}`);
assert((await api("GET", `/api/notes?trackId=${r.json.id}`)).json.map((n) => n.body + (n.versionId === vs[2].id)).join() === "snare downtrue", "with its note");

// A stem alone, back under its song; and with the song gone, as its own.
const glow = await upload("glow.wav");
const bass = await upload("glow bass.wav");
await api("DELETE", `/api/tracks/${bass.id}`);
r = await api("POST", `/api/trash/${bass.id}/restore`);
assert(r.json.parentId === glow.id && r.json.title === "bass", "stem back under its song");
await api("DELETE", `/api/tracks/${bass.id}`);
await api("DELETE", `/api/tracks/${glow.id}?forever=1`);
r = await api("POST", `/api/trash/${bass.id}/restore`);
assert(r.status === 200 && r.json.parentId === null && r.json.title === "glow bass", `stem on its own: ${r.json?.title}`);

// Emptying, expiring, and other people's trash.
const url = r.json.currentVersion.url;
await api("DELETE", `/api/tracks/${bass.id}`);
const mine = token;
token = (await api("POST", "/api/auth/signup", { email: `smoke-t2-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Other" })).json.token;
assert((await trash()).length === 0 && (await api("POST", `/api/trash/${bass.id}/restore`)).status === 404, "someone else can't see or restore it");
await api("DELETE", `/api/trash/${bass.id}`);
token = mine;
assert((await trash()).length === 1 && (await plays(url)) === 200, "or empty it");
await api("DELETE", "/api/trash");
assert((await trash()).length === 0 && (await plays(url)) === 404, "emptied, file too");
const oUrl = (await versions(other.id))[0].url;
await api("DELETE", `/api/tracks/${other.id}`);
sql(`UPDATE trash SET deleted_at = deleted_at - 31 * 86400000 WHERE user_id = '${me}'`);
assert((await trash()).length === 0 && (await plays(oUrl)) === 404, "gone after 30 days, file too");

// Notes with the app's own id: sending one twice saves it once.
const left = (await library()).tracks[0];
const id = crypto.randomUUID();
const body = { id, trackId: left.id, versionId: null, atMs: 10, body: "wider", createdAt: Date.now() - 86400000 };
r = await api("POST", "/api/notes", body);
const r2 = await api("POST", "/api/notes", body);
assert(r.status === 201 && r2.status === 200 && r.json.id === id && r2.json.createdAt === body.createdAt, `note once: ${r.status} ${r2.status}`);
assert((await api("GET", `/api/notes?trackId=${left.id}`)).json.filter((n) => n.id === id).length === 1, "one note");

for (const t of (await library()).tracks) await api("DELETE", `/api/tracks/${t.id}?forever=1`);
console.log(`smoke-trash: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
