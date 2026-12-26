// Smoke test for bars and sections: kept with a version, carried to the next one, set by hand.
// Usage: node scripts/smoke-bars.mjs [baseUrl]   (default http://localhost:8788)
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

let fill = 0;
async function upload(filename, { bars, durationMs = 60000, same } = {}) {
	const bytes = new Uint8Array(3000).fill(same ?? ++fill);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav" });
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, { parts: [part.json], durationMs, peaks: Array(200).fill(0.5), analysis: { lufs: -9 - fill, bpm: 97.5, key: "A minor", sampleRate: 44100, channels: 2 }, bars });
	assert(done.status === 200, `complete ${filename}: ${done.status} ${done.text}`);
	return done.json;
}
const wav = (bpm, markers = []) => ({ bpm, beats: 4, startMs: bpm ? 0 : null, markers });

let r = await api("POST", "/api/auth/signup", { email: `smoke-bars-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Bars Smoke" });
assert(r.status === 201, `signup ${r.status}`);
token = r.json.token;

let t = await upload("tune_1.wav", { bars: wav(140.125, [{ atMs: 8000, name: "Verse" }, { atMs: 0, name: "Intro" }]) });
const id = t.id;
const v1 = t.currentVersion;
assert(v1.bpm === 140.125 && !v1.bpmManual, `the file's tempo beats the detected one, unrounded: ${v1.bpm}`);
assert(v1.bars.markers.map((m) => m.name).join() === "Intro,Verse", "sections kept, in order");

const patch = async (vid, p) => { const x = await api("PATCH", `/api/tracks/${id}/versions/${vid}`, p); assert(x.status === 200, `patch ${x.status} ${x.text}`); return x.json; };
let v = await patch(v1.id, { analysis: { bpm: 97.5, key: "A minor", lufs: -9 } });
assert(v.bpm === 140.125, "measuring again doesn't undo it");
v = await patch(v1.id, { bpm: 150.123 });
assert(v.bpm === 150.123 && v.bpmManual, `typed BPM isn't rounded away: ${v.bpm}`);
v = await patch(v1.id, { bpm: null });
assert(v.bpm === 140.125 && !v.bpmManual, "clearing it goes back to the file's");
await patch(v1.id, { bpm: 150 });

t = await upload("tune_2.wav", { bars: wav(145), durationMs: 90000 });
assert(t.id === id && t.currentVersion.bpm === 145 && !t.currentVersion.bpmManual, `a typed tempo doesn't carry over a new file's own: ${t.currentVersion.bpm}`);
assert(t.currentVersion.bars.markers.length === 0, "sections don't carry to another length");

const hand = { ...wav(145, [{ atMs: 1000, name: "Drop" }]), manual: true };
v = await patch(t.currentVersion.id, { bars: hand });
assert(v.bars.manual && v.bars.markers[0].name === "Drop", "set by hand");
v = await patch(v.id, { fileBars: wav(99) });
assert(v.bpm === 145 && v.bars.manual, "reading the file later doesn't replace that");
t = await upload("tune_3.mp3", { bars: null, durationMs: 90020 });
assert(t.currentVersion.bars.markers[0].name === "Drop" && t.currentVersion.bpm === 145, "an MP3 of the same length keeps it all");
t = await upload("tune_4.mp3", { bars: null, durationMs: 120000 });
assert(t.currentVersion.bars.startMs === 0 && !t.currentVersion.bars.markers.length, "a longer one keeps bar 1 only");

// Read later: an upload from before this existed.
t = await upload("old.wav");
assert(t.currentVersion.bars === null && t.currentVersion.bpm === 97.5, "not read yet");
let o = await api("PATCH", `/api/tracks/${t.id}/versions/${t.currentVersion.id}`, { fileBars: wav(97, [{ atMs: 5, name: "A" }]) });
assert(o.json.bars.markers.length === 1 && o.json.bpm === 97, "filled in later");
o = await api("PATCH", `/api/tracks/${t.id}/versions/${t.currentVersion.id}`, { bars: null });
assert(o.json.bars === null, "and handed back to be read again");
r = await upload("old.wav", { bars: wav(97), same: fill });
assert(r.duplicateOfVersion === 1 && r.currentVersion.bars?.bpm === 97, "the same file dropped in again adds them");

r = await api("PATCH", `/api/tracks/${t.id}/versions/${t.currentVersion.id}`, { bars: { bpm: 1e9, beats: 4, startMs: 0, markers: [] } });
assert(r.status === 400, `nonsense refused: ${r.status}`);

// Recently deleted gives them back.
await api("DELETE", `/api/tracks/${id}/versions/${v1.id}`);
r = await api("POST", `/api/trash/${v1.id}/restore`);
assert(r.status === 200, `restore ${r.status} ${r.text}`);
v = (await api("GET", `/api/tracks/${id}/versions`)).json.find((x) => x.id === v1.id);
assert(v.bars.markers.length === 2, "restored with its sections");

for (const x of [id, t.id]) await api("DELETE", `/api/tracks/${x}?forever=1`);
console.log(`${passed} checks passed`);
