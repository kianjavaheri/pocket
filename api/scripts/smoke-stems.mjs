// Smoke test for stems: automatic filing, "needs a look" suggestions, stem versions, confirming,
// "its own song", deleting a song with stems, and the one-time regroup of older libraries.
// Usage: node scripts/smoke-stems.mjs [baseUrl] [d1-id]   (local only: uses `cf d1 raw --local`)
import { execFileSync } from "node:child_process";

const BASE = process.argv[2] ?? "http://localhost:8788";
const DB = process.argv[3] ?? "71fe079c-8020-4bf8-b58d-569288f3c0f5";
let token = "";
let passed = 0;

function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}
const sql = (q) => execFileSync("cf", ["d1", "raw", DB, "--local", "--sql", q], { stdio: ["ignore", "pipe", "pipe"] });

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
	return { status: res.status, json: text ? JSON.parse(text) : null, text };
}

let seed = 0;
async function upload(filename, extra = {}) {
	const bytes = new Uint8Array(3000 + ++seed).fill(seed % 250);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", ...extra });
	assert(init.status === 201, `create ${filename}: ${init.status} ${init.text}`);
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, {
		parts: [part.json],
		durationMs: 30000 + seed,
		peaks: Array.from({ length: 50 }, (_, i) => ((i * seed) % 100) / 100),
		analysis: { lufs: -10 - seed / 10, peakDb: -1, bpm: 140, key: "A minor", sampleRate: 44100, channels: 2 },
	});
	assert(done.status === 200, `complete ${filename}: ${done.status} ${done.text}`);
	return done.json;
}
const library = async () => (await api("GET", "/api/library")).json.tracks;
const byTitle = (tracks, title) => tracks.find((t) => t.title === title);

let r = await api("POST", "/api/auth/signup", { email: `smoke-s-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Stems Smoke" });
assert(r.status === 201, `signup ${r.status}`);
token = r.json.token;
await library(); // runs the one-time regroup on an empty library

const chowa = await upload("chowa.wav");
assert(!chowa.parentId, "song is top level");

// Clear stems file under the song, named by what follows the song's name.
let s = await upload("chowa_8 synth.wav");
assert(s.parentId === chowa.id && s.title === "synth", `synth filed: ${s.parentId} ${s.title}`);
s = await upload("chowa_7 drums.wav");
assert(s.parentId === chowa.id && s.title === "drums", "drums filed");
const drumsId = s.id;
// The same stem from a later version is a new version of that stem.
s = await upload("chowa_8 drums.wav");
assert(s.id === drumsId && s.versionCount === 2 && s.currentVersion.filename === "chowa_8 drums.wav", `drums v2: ${s.id} ${s.versionCount}`);
// A plain re-export is still a version of the song.
s = await upload("chowa_9.wav");
assert(s.id === chowa.id && s.versionCount === 2, "chowa_9 is a version");
// A file named exactly like a stem isn't swallowed by it.
s = await upload("drums.wav");
assert(!s.parentId && s.id !== drumsId, "plain 'drums' is its own song");

// Unsure: song name plus words that aren't stem words → own song, flagged.
const home = await upload("home.wav");
s = await upload("home_2 zack fox.wav");
assert(!s.parentId && s.suggestedParentId === home.id, `suggested: ${s.suggestedParentId}`);
const zack = s.id;
// Typo → flagged too.
s = await upload("chowwa bass.wav");
assert(!s.parentId && s.suggestedParentId === chowa.id, "typo suggested");
const typo = s.id;

// Confirm the typo one: filed as "bass"; dismiss the other: stays, never suggested again.
r = await api("PATCH", `/api/tracks/${typo}`, { parentId: chowa.id });
assert(r.status === 200 && r.json.parentId === chowa.id && r.json.title === "bass", `confirm: ${r.status} ${r.text}`);
r = await api("PATCH", `/api/tracks/${zack}`, { parentId: null });
assert(r.status === 200 && !r.json.parentId && !r.json.suggestedParentId, "dismiss");
await upload("home_3.wav"); // triggers a regroup
let lib = await library();
assert(!byTitle(lib, "home_2 zack fox").suggestedParentId, "dismissed stays dismissed");

// Stem → its own song: back under its file name, and it isn't re-filed.
r = await api("PATCH", `/api/tracks/${drumsId}`, { parentId: null });
assert(r.json.title === "chowa_8 drums" && !r.json.parentId && r.json.versionCount === 2, `own song: ${r.json.title}`);
await upload("chowa_10.wav");
lib = await library();
assert(!byTitle(lib, "chowa_8 drums").parentId, "own song not re-filed");

// Stems uploaded before their song get filed when the song arrives.
await upload("glow bass.wav");
await upload("glow vox.wav");
const glow = await upload("glow.wav");
lib = await library();
assert(lib.filter((t) => t.parentId === glow.id).map((t) => t.title).sort().join() === "bass,vox", "earlier stems adopted");

// Deleting a song deletes its stems.
r = await api("DELETE", `/api/tracks/${glow.id}`);
lib = await library();
assert(!lib.some((t) => t.parentId === glow.id) && !byTitle(lib, "glow"), "song + stems deleted");

// One-time regroup: a library from before stems (duplicate titles under the legacy key, unfiled stems).
const old1 = await upload("wide nest.wav");
const old2 = await upload("wide nest_2.wav", { forceNewTrack: true });
const old3 = await upload("wide nest keys.wav", { forceNewTrack: true });
const me = (await api("GET", "/api/me")).json;
sql(`UPDATE tracks SET stem_lock = 0, parent_id = NULL, title_key = 'wide nest 2' WHERE id = '${old2.id}'`);
sql(`UPDATE tracks SET stem_lock = 0, parent_id = NULL WHERE id = '${old3.id}'`);
sql(`UPDATE users SET regrouped_at = NULL WHERE id = '${me.id}'`);
lib = await library();
const nest = lib.find((t) => t.id === old1.id);
assert(nest && nest.versionCount === 2 && !lib.some((t) => t.id === old2.id), `duplicates merged: ${nest?.versionCount}`);
assert(lib.find((t) => t.id === old3.id)?.parentId === old1.id, "legacy stem filed");

// Filed wrong: a version becomes a stem of its song, and a stem becomes a version again.
await upload("mirror.wav");
const mirror = await upload("mirror (Master).wav");
assert(mirror.versionCount === 2, `mirror has two versions: ${mirror.versionCount}`);
const added = mirror.updatedAt;
const v2 = mirror.currentVersion.id;
const note = (await api("POST", "/api/notes", { trackId: mirror.id, versionId: v2, atMs: 1000, body: "too loud" })).json;
let split = await api("POST", `/api/tracks/${mirror.id}/versions/${v2}/split`, { as: "stem" });
assert(split.status === 200, `split ${split.status} ${split.text}`);
assert(split.json.from.versionCount === 1 && split.json.from.currentVersion.id !== v2, "the song keeps the other version");
assert(split.json.made.parentId === mirror.id && split.json.made.currentVersion.id === v2, "the version is a stem of the song");
const notes = (await api("GET", `/api/notes?trackId=${split.json.made.id}`)).json;
assert(notes.length === 1 && notes[0].id === note.id, "its note went along");
assert((await api("POST", `/api/tracks/${mirror.id}/versions/${mirror.currentVersion.id}/split`, { as: "song" })).status === 404, "a version that left isn't there");
const only = split.json.from.currentVersion.id;
assert((await api("POST", `/api/tracks/${mirror.id}/versions/${only}/split`, { as: "song" })).status === 400, "the only version can't leave");
const back = await api("PATCH", `/api/tracks/${split.json.made.id}`, { versionOf: mirror.id });
assert(back.status === 200 && back.json.id === mirror.id && back.json.versionCount === 2, `stem back as a version: ${back.status} ${back.json?.versionCount}`);
assert((await api("GET", `/api/notes?trackId=${mirror.id}`)).json.length === 1, "note back too");
split = await api("POST", `/api/tracks/${mirror.id}/versions/${v2}/split`, { as: "song" });
assert(split.json.made.parentId === null && split.json.made.versionCount === 1, "a version as its own song");

// Editing a song doesn't touch its place in the library.
const tag = (await api("POST", "/api/tags", { name: "Smoke", color: "#7FB2F0" })).json;
const edited = (await api("PATCH", `/api/tracks/${mirror.id}`, { tagIds: [tag.id], title: "mirror two" })).json;
assert(edited.updatedAt === added && edited.createdAt === mirror.createdAt, "tags and a new name leave its dates alone");

// Stems go with a version: said when they're added, later, or not at all.
const tide = await upload("tide.wav");
const tide1 = tide.currentVersion.id;
const tide2 = (await upload("tide_2.wav")).currentVersion.id;
const kick = await upload("low thing.wav", { trackId: undefined, madeFor: tide1 });
assert(!kick.parentId, "without a song to go with it's a song");
const addStem = async (filename, madeFor, to = tide.id) => {
	const bytes = new Uint8Array(3000 + ++seed).fill(seed % 250);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", madeFor });
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	return api("POST", `/api/uploads/${init.json.versionId}/complete`, { parts: [part.json], durationMs: 30000, peaks: [0.1, 0.2], analysis: { lufs: -10, peakDb: -1 }, stemOf: to });
};
let pad = (await addStem("pad.wav", tide1)).json;
assert(pad.parentId === tide.id && pad.title === "pad" && pad.currentVersion.madeFor === tide1, `added as a stem: ${pad.parentId} ${pad.currentVersion?.madeFor}`);
const padFile = pad.currentVersion.id;
pad = (await addStem("pad.wav", tide2)).json;
assert(pad.versionCount === 2 && pad.currentVersion.madeFor === tide2, `the same stem again: ${pad.versionCount} ${pad.currentVersion?.madeFor}`);
const lead = (await addStem("tide_2 lead.wav")).json;
assert(lead.parentId === tide.id && lead.title === "lead" && !lead.currentVersion.madeFor, `a named one: ${lead.title}`);
let files = await api("GET", `/api/tracks/${tide.id}/stems`);
assert(files.status === 200 && files.json.length === 3 && files.json.find((f) => f.id === padFile)?.madeFor === tide1, `all their files: ${files.text.slice(0, 200)}`);
let said = await api("PATCH", `/api/tracks/${lead.id}/versions/${lead.currentVersion.id}`, { madeFor: tide1 });
assert(said.status === 200, `made for: ${said.status} ${said.text}`);
files = await api("GET", `/api/tracks/${tide.id}/stems`);
assert(files.json.find((f) => f.id === lead.currentVersion.id)?.madeFor === tide1, "said afterwards");
const other = (await api("POST", "/api/auth/signup", { email: `smoke-s2-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Someone" })).json.token;
const mine = token;
token = other;
assert((await api("GET", `/api/tracks/${tide.id}/stems`)).status === 404 || !(await api("GET", `/api/tracks/${tide.id}/stems`)).json.length, "nobody else sees them");
const stray = await addStem("stray.wav", tide1);
assert(stray.status === 200 && !stray.json.parentId, `nobody else's song gets a stem: ${stray.status}`);
await api("DELETE", `/api/tracks/${stray.json.id}`);
token = mine;

// Clean up.
for (const t of await library()) if (!t.parentId) await api("DELETE", `/api/tracks/${t.id}`);
assert((await library()).length === 0, "cleanup");
console.log(`${passed} passed`);
