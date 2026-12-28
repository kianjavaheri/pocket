// Smoke test for back-catalog imports: the upload check, back-dated versions slotting in by
// render date (current version untouched), and duplicate detection across all versions.
// Usage: node scripts/smoke-backload.mjs [baseUrl]   (default http://localhost:8788)
// Creates a throwaway account and deletes the tracks it made.

const BASE = process.argv[2] ?? "http://localhost:8788";
const DAY = 86_400_000;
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
	return { status: res.status, json: text ? JSON.parse(text) : null, text };
}

const peaks = (seed) => Array.from({ length: 200 }, (_, i) => Math.round(Math.abs(Math.sin(i / 7 + seed)) * 100) / 100);

async function upload(filename, fill, { exportedAt, seed = fill, lufs = -9 - fill / 10 } = {}) {
	const bytes = new Uint8Array(3000).fill(fill);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", exportedAt });
	assert(init.status === 201, `create ${filename}: ${init.status} ${init.text}`);
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, {
		parts: [part.json],
		durationMs: 60000,
		peaks: peaks(seed),
		analysis: { lufs, peakDb: -0.3, bpm: 140, key: "A minor", sampleRate: 44100, channels: 2 },
	});
	assert(done.status === 200, `complete ${filename}: ${done.status} ${done.text}`);
	return done.json;
}

const versions = async (id) => (await api("GET", `/api/tracks/${id}/versions`)).json.map((v) => `${v.versionNumber}:${v.filename}`).sort();

let r = await api("POST", "/api/auth/signup", { email: `smoke-b-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Backload Smoke" });
assert(r.status === 201, `signup ${r.status}`);
token = r.json.token;
const now = Date.now();

// A render uploaded the normal way.
let t = await upload("Song_3.wav", 3);
const id = t.id;
assert(t.currentVersion.filename === "Song_3.wav", "first upload is current");

// The check endpoint knows it (filename + size), and not the others.
r = await api("POST", "/api/uploads/check", { files: [{ filename: "song_3.WAV", sizeBytes: 3000 }, { filename: "Song_1.wav", sizeBytes: 3000 }, { filename: "Song_3.wav", sizeBytes: 1 }] });
assert(JSON.stringify(r.json.existing) === "[0]", `check: ${JSON.stringify(r.json)}`);
assert(JSON.stringify(r.json.tracks) === JSON.stringify([id]), "check says which song");

// Older renders imported later slot in by date; the newest stays current.
t = await upload("Song_1.wav", 1, { exportedAt: now - 10 * DAY });
assert(t.id === id && t.currentVersion.filename === "Song_3.wav", `back-dated v1 keeps current: ${t.currentVersion.filename}`);
t = await upload("Song_2.wav", 2, { exportedAt: now - 5 * DAY });
assert(t.currentVersion.filename === "Song_3.wav" && t.currentVersion.versionNumber === 3, `current renumbered to v3: v${t.currentVersion.versionNumber}`);
let v = await versions(id);
assert(v.join() === "1:Song_1.wav,2:Song_2.wav,3:Song_3.wav", `chronological numbering: ${v}`);

// The same audio as an old version, imported again under another name, is dropped.
t = await upload("Song_1 (master).wav", 1, { exportedAt: now - 9 * DAY });
assert(t.duplicateOfVersion === 1 && t.versionCount === 3, `back-dated duplicate dropped: ${t.duplicateOfVersion}`);

// A fresh re-render identical to an old mix is still a new current version (reverting a mix).
t = await upload("Song_4.wav", 1);
assert(!t.duplicateOfVersion && t.currentVersion.filename === "Song_4.wav" && t.currentVersion.versionNumber === 4, "fresh render of an old mix becomes current");
// …but re-exporting the current one unchanged is dropped, as before.
t = await upload("Song_5.wav", 1);
assert(t.duplicateOfVersion === 4, `unchanged re-export dropped: ${t.duplicateOfVersion}`);

// Moving an old file into the export folder can give it a new date: still the version it was, whatever the waveform.
r = await api("POST", "/api/uploads/check", { files: [{ filename: "Song_2.wav", sizeBytes: 3000, modifiedAt: now - 5 * DAY }] });
assert(JSON.stringify(r.json.existing) === "[0]", `moved file known: ${JSON.stringify(r.json)}`);
t = await upload("song_2.WAV", 2, { exportedAt: Date.now(), seed: 2.01 });
assert(t.duplicateOfVersion === 2 && t.versionCount === 4 && t.currentVersion.filename === "Song_4.wav", `re-dated old file dropped: ${t.duplicateOfVersion} ${t.versionCount} ${t.currentVersion.filename}`);
// The same name with other audio is a new render.
t = await upload("Song_2.wav", 7);
assert(!t.duplicateOfVersion && t.versionCount === 5 && t.currentVersion.versionNumber === 5, "same name, new audio: new version");

// A song that only exists in the back catalog keeps its render date for "Recent".
t = await upload("Old Idea.wav", 9, { exportedAt: now - 30 * DAY });
assert(Math.abs(t.updatedAt - (now - 30 * DAY)) < 2000 && Math.abs(t.currentVersion.createdAt - (now - 30 * DAY)) < 2000, `back-dated track dates: ${new Date(t.updatedAt).toISOString()}`);
const oldId = t.id;

// Future dates are clamped to now.
t = await upload("Future.wav", 11, { exportedAt: now + 10 * DAY });
assert(t.currentVersion.createdAt <= Date.now(), "future exportedAt clamped");

for (const tid of [id, oldId, t.id]) assert((await api("DELETE", `/api/tracks/${tid}`)).status === 204, "cleanup");
console.log(`✔ ${passed} backload checks passed against ${BASE}`);
