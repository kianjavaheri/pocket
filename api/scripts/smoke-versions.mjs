// Smoke test: tempo/key in names. "flies 156BPM C#m" is a version of "flies", BPM/key come from the
// file name, identical renders collapse, "version of" merges, and the one-time tidy picks this up.
// Usage: node scripts/smoke-versions.mjs [baseUrl] [d1-id]   (local only: uses `cf d1 raw --local`)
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
/** `audio` picks the content: same number = byte-identical render (same size, waveform, loudness). */
async function upload(filename, audio, extra = {}) {
	const bytes = new Uint8Array(4000 + audio).fill(audio % 250);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", ...extra });
	assert(init.status === 201, `create ${filename}: ${init.status} ${init.text}`);
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, {
		parts: [part.json],
		durationMs: 30000 + audio,
		peaks: Array.from({ length: 50 }, (_, i) => ((i * audio) % 100) / 100),
		analysis: { lufs: -10 - audio / 10, peakDb: -1, bpm: 120, key: "A minor", sampleRate: 44100, channels: 2 },
	});
	assert(done.status === 200, `complete ${filename}: ${done.status} ${done.text}`);
	return done.json;
}
const versions = async (id) => (await api("GET", `/api/tracks/${id}/versions`)).json;
const library = async () => (await api("GET", "/api/library")).json.tracks;

let r = await api("POST", "/api/auth/signup", { email: `smoke-v-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Versions Smoke" });
assert(r.status === 201, `signup ${r.status}`);
token = r.json.token;
const me = r.json.user.id;
await library();

// A tagged export of an existing song is its next version, with tempo/key from the name.
const flies = await upload("flies.wav", 1);
let t = await upload("flies 156BPM C#m.wav", 2);
assert(t.id === flies.id && t.versionCount === 2, `tagged export is v2 of flies: ${t.title} ${t.versionCount}`);
assert(t.title === "flies", "title stays flies");
assert(t.currentVersion.bpm === 156 && t.currentVersion.key === "C# minor", `tempo/key from name: ${t.currentVersion.bpm} ${t.currentVersion.key}`);
assert(t.currentVersion.bpmManual && t.currentVersion.keyManual, "pinned like typed values");

// Same render saved again under a tagged name: skipped, but the name's tempo still lands.
const lum = await upload("lum.wav", 3);
t = await upload("lum 160BPM Bm or F#m.wav", 3);
assert(t.id === lum.id && t.versionCount === 1 && t.duplicateOfVersion === 1, `identical render skipped: ${t.versionCount} ${t.duplicateOfVersion}`);
assert(t.currentVersion.bpm === 160, `bpm from name onto the kept version: ${t.currentVersion.bpm}`);
assert(t.currentVersion.key === "A minor" && !t.currentVersion.keyManual, "hedged key left to detection");

// Not a stem question any more.
let lib = await library();
assert(!lib.some((x) => x.suggestedParentId), "no maybe-stems for tagged names");

// "Version of": fold a maybe-stem into the song.
const ede = await upload("ede.wav", 4);
const maybe = await upload("ede no ok.wav", 5);
assert(maybe.suggestedParentId === ede.id, "ede no ok is a maybe");
r = await api("PATCH", `/api/tracks/${maybe.id}`, { versionOf: ede.id });
assert(r.status === 200 && r.json.id === ede.id && r.json.versionCount === 2, `merged as version: ${r.status} ${r.text.slice(0, 120)}`);
lib = await library();
assert(!lib.some((x) => x.id === maybe.id), "merged track gone");
r = await api("PATCH", `/api/tracks/${ede.id}`, { versionOf: ede.id });
assert(r.status === 400, "can't merge into itself");

// "Version of" with custom container title: container renames, version filenames stay intact.
const inst = await upload("beat_inst.wav", 10);
const vox = await upload("friend_vox.wav", 11);
r = await api("PATCH", `/api/tracks/${vox.id}`, { versionOf: inst.id, title: "2gether" });
assert(r.status === 200 && r.json.id === inst.id && r.json.title === "2gether" && r.json.versionCount === 2, `merged with custom title: ${r.status} ${r.text.slice(0, 120)}`);
const mergedVersions = await versions(inst.id);
assert(
	mergedVersions.some((x) => x.filename === "beat_inst.wav") && mergedVersions.some((x) => x.filename === "friend_vox.wav"),
	`version filenames preserved: ${mergedVersions.map((x) => x.filename).join(", ")}`,
);
// New exports under either version's name still land in the renamed container, which keeps its name.
t = await upload("beat_inst.wav", 14);
assert(t.id === inst.id && t.title === "2gether" && t.versionCount === 3, `instrumental export joins 2gether: ${t.title} ${t.versionCount}`);
t = await upload("friend_vox_2.wav", 15);
assert(t.id === inst.id && t.title === "2gether" && t.versionCount === 4, `vocal export joins 2gether: ${t.title} ${t.versionCount}`);
t = await upload("2gether.wav", 16);
assert(t.id === inst.id && t.versionCount === 5, `container's own name joins it: ${t.versionCount}`);

// Auto-titling: "julien_5.mp3" + "julien_7.mp3" → container titled "julien", keeping version filenames.
const j5 = await upload("julien_5.mp3", 12);
assert(j5.title === "julien", `julien_5 auto-titled as julien (got ${j5.title})`);
const j7 = await upload("julien_7.mp3", 13);
assert(j7.id === j5.id && j7.title === "julien" && j7.versionCount === 2, `julien_7 matched julien as v2 (got ${j7.title}, v${j7.versionCount})`);
// Legacy track already titled "legacy_5" gets cleaned on regroup.
sql(`UPDATE tracks SET title = 'julien_5' WHERE id = '${j5.id}'`);
sql(`UPDATE users SET regrouped_at = NULL WHERE id = '${me}'`);
lib = await library();
assert(lib.find((x) => x.id === j5.id)?.title === "julien", "legacy julien_5 cleaned to julien on regroup");

// Older libraries: separate "sirens" + "sirens 140BPM A#" (identical audio) get tidied once.
const sirens = await upload("sirens.wav", 6);
const tagged = await upload("sirens x.wav", 6, { forceNewTrack: true });
sql(`UPDATE tracks SET title = 'sirens 140BPM A#', title_key = 'sirens 140bpm a#', stem_lock = 0, suggested_parent_id = '${sirens.id}' WHERE id = '${tagged.id}'`);
sql(`UPDATE track_versions SET filename = 'sirens 140BPM A#.wav', created_at = created_at + 1000 WHERE track_id = '${tagged.id}'`);
sql(`UPDATE users SET regrouped_at = NULL WHERE id = '${me}'`);
lib = await library();
const s = lib.find((x) => x.id === sirens.id);
assert(!lib.some((x) => x.id === tagged.id), "tagged duplicate merged");
assert(s && s.versionCount === 1, `identical audio collapsed to one version: ${s?.versionCount}`);
assert(s.currentVersion.bpm === 140 && s.currentVersion.key === "Bb major", `tempo/key carried to kept version: ${s.currentVersion.bpm} ${s.currentVersion.key}`);
const v = await versions(sirens.id);
assert(v.length === 1, "one version row");

console.log(`smoke-versions: ${passed} passed`);
