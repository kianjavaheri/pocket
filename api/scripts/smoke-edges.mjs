// Smoke test for the awkward cases: a changed mix that looks the same, retried and cancelled uploads,
// renamed songs, odd file names, big collections, several links to one song, details in downloads.
// Usage: node scripts/smoke-edges.mjs [baseUrl]   (local only: makes a throwaway account)
const BASE = process.argv[2] ?? "http://localhost:8788";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(BASE)) throw new Error("local only");
let token = "";
let passed = 0;
let failed = 0;
function assert(cond, msg) {
	if (cond) passed++;
	else {
		failed++;
		console.log(`FAIL: ${msg}`);
	}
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
	return { status: res.status, json, text, headers: res.headers };
}
/** Same `size` = same size and waveform; `fill` decides the actual bytes. */
async function upload(filename, size, fill = size % 250, extra = {}) {
	const bytes = new Uint8Array(5000 + size).fill(fill);
	const init = await api("POST", "/api/uploads", { filename, sizeBytes: bytes.length, mime: "audio/wav", ...extra });
	if (init.status !== 201) throw new Error(`create ${filename}: ${init.status} ${init.text}`);
	const part = await api("PUT", `/api/uploads/${init.json.versionId}/parts/1`, bytes, { "content-type": "application/octet-stream" });
	const body = { parts: [part.json], durationMs: 30000, peaks: Array.from({ length: 50 }, (_, i) => ((i * size) % 100) / 100), analysis: { lufs: -8, peakDb: -1, bpm: 120, key: "A minor", sampleRate: 44100, channels: 2 } };
	const done = await api("POST", `/api/uploads/${init.json.versionId}/complete`, body);
	if (done.status !== 200) throw new Error(`complete ${filename}: ${done.status} ${done.text}`);
	return Object.assign(done.json, { init: init.json, again: () => api("POST", `/api/uploads/${init.json.versionId}/complete`, body) });
}
const versions = async (id) => (await api("GET", `/api/tracks/${id}/versions`)).json;
const library = async () => (await api("GET", "/api/library")).json.tracks;

let r = await api("POST", "/api/auth/signup", { email: `smoke-e-${Date.now()}@example.com`, password: "correct horse battery", displayName: "Edges Smoke" });
if (r.status !== 201) throw new Error(`signup ${r.status}`);
token = r.json.token;
await library();

// Same size, waveform and loudness but different bytes: a new mix, not a copy.
const loud = await upload("loud.wav", 1, 1);
let t = await upload("loud_2.wav", 1, 2);
assert(t.id === loud.id && t.versionCount === 2 && !t.duplicateOfVersion && t.uploadedVersionNumber === 2, `changed mix kept: ${t.versionCount} ${t.duplicateOfVersion}`);
t = await upload("loud_3.wav", 1, 2);
assert(t.versionCount === 2 && t.duplicateOfVersion === 2, `same bytes skipped: ${t.versionCount} ${t.duplicateOfVersion}`);

// Finishing twice (the answer got lost) gives the same answer.
t = await upload("loud_4.wav", 2);
r = await t.again();
assert(r.status === 200 && r.json.id === loud.id && r.json.uploadedVersionNumber === 3 && r.json.versionCount === 3, `complete twice: ${r.status} ${r.json?.uploadedVersionNumber}`);

// A cancelled or abandoned upload leaves no gap in the numbers.
r = await api("POST", "/api/uploads", { filename: "loud_5.wav", sizeBytes: 10, mime: "audio/wav" });
t = await upload("loud_6.wav", 3);
assert(t.uploadedVersionNumber === 4 && t.currentVersion.versionNumber === 4, `no gap: v${t.currentVersion.versionNumber}`);
await api("DELETE", `/api/uploads/${r.json.versionId}`);
const numbers = (await versions(loud.id)).map((v) => v.versionNumber).sort();
assert(numbers.join() === "1,2,3,4", `numbers ${numbers}`);

// "Is it here already?": the same name and size, but rendered again since, is new.
const f = { filename: "loud_6.wav", sizeBytes: 5003 };
r = await api("POST", "/api/uploads/check", { files: [f, { ...f, modifiedAt: Date.now() - 3600_000 }, { ...f, modifiedAt: Date.now() + 60_000 }] });
assert(r.status === 200 && r.json.existing.join() === "0,1", `check: ${r.text}`);

// A renamed song keeps its name and still collects its exports and stems.
const chowa = await upload("chowa.wav", 10);
const drums = await upload("chowa drums.wav", 11);
assert(drums.parentId === chowa.id, "drums filed");
await api("PATCH", `/api/tracks/${chowa.id}`, { title: "Summer (demo 5)" });
await api("PATCH", `/api/tracks/${drums.id}`, { title: "Big kit" });
t = await upload("chowa_2.wav", 12);
assert(t.id === chowa.id && t.title === "Summer (demo 5)", `renamed song keeps its name: ${t.title}`);
t = await upload("chowa bass.wav", 13);
assert(t.parentId === chowa.id && t.title === "bass", `stem of a renamed song: ${t.parentId} ${t.title}`);
t = await upload("chowa_2 drums.wav", 14);
assert(t.id === drums.id && t.title === "Big kit" && t.versionCount === 2, `export of a renamed stem: ${t.title} ${t.versionCount}`);
t = await upload("chowa_3 drums.wav", 14);
assert(t.id === drums.id && t.versionCount === 2 && t.duplicateOfVersion === 2, `identical stem folds into the one there: ${t.title} ${t.versionCount} ${t.duplicateOfVersion}`);
t = await upload("chowa [keys].wav", 15);
assert(t.parentId === chowa.id && t.title === "keys", `bracketed stem: ${t.parentId === chowa.id} "${t.title}"`);

// File names.
for (const [name, title, bpm, key] of [
	["beat no.12.wav", "beat no.12", null, null],
	["hollow [master].wav", "hollow", null, null],
	["Te Ama.wav", "Te Ama", null, null],
	["sub -3 dB.wav", "sub -3 dB", null, null],
	["river 140bpm bb.wav", "river", 140, "Bb major"],
	["stone 92 BPM Ebm.wav", "stone", 92, "Eb minor"],
]) {
	t = await upload(name, 20 + title.length);
	const v = t.currentVersion;
	assert(t.title === title, `"${name}" is called "${t.title}"`);
	assert((v.bpmManual ? v.bpm : null) === bpm && (v.keyManual ? v.key : null) === key, `"${name}": ${v.bpmManual} ${v.bpm} ${v.keyManual} ${v.key}`);
}

// A tag can't take another's name; a note on a version that's gone is kept.
r = await api("POST", "/api/tags", { name: "dark", color: "#ff0000" });
const tag = (await api("POST", "/api/tags", { name: "light", color: "#ff0000" })).json;
r = await api("PATCH", `/api/tags/${tag?.id}`, { name: "dark" });
assert(r.status === 409, `tag rename clash: ${r.status} ${r.text}`);
r = await api("POST", "/api/notes", { trackId: chowa.id, versionId: "gone", atMs: 5, body: "louder" });
assert(r.status === 201 || r.status === 200, `note on a deleted version: ${r.status} ${r.text}`);

// More songs than D1 takes values in one query (100), in a collection and shared.
const many = [];
for (let i = 0; i < 110; i += 11) many.push(...(await Promise.all(Array.from({ length: 11 }, (_, j) => upload(`${"abcdefghijk"[j]}${"lmnopqrstu"[i / 11]}xq.wav`, 100 + i + j, undefined, { forceNewTrack: true })))));
r = await api("POST", "/api/packs", { name: "Everything", trackIds: many.map((x) => x.id) });
assert(r.status === 201, `big collection: ${r.status} ${r.text.slice(0, 100)}`);
const pack = r.json;
r = await api("POST", "/api/shares", { kind: "pack", targetId: pack?.id });
const page = await api("GET", `/s/${r.json?.token}`);
assert(page.status === 200 && page.text.includes("<h1>Everything</h1>"), `shared page: ${page.status}`);
r = await api("POST", "/api/packs", { name: "Broken", trackIds: ["nope"] });
assert(r.status === 400 && !(await api("GET", "/api/packs")).text.includes("Broken"), "a collection with unknown songs isn't made");

// Two songs with a link each, merged: settings reach both links, and "stop sharing" ends both.
const a = await upload("linka.wav", 300);
const b = await upload("zzlinkb.wav", 301, undefined, { forceNewTrack: true });
const [la, lb] = [(await api("POST", "/api/shares", { kind: "track", targetId: a.id })).json, (await api("POST", "/api/shares", { kind: "track", targetId: b.id })).json];
await api("PATCH", `/api/tracks/${b.id}`, { versionOf: a.id });
await api("PATCH", `/api/shares/${la.token}`, { password: "abc" });
const live = (await api("GET", "/api/shares")).json.filter((s) => s.targetId === a.id);
assert(live.length === 2 && live.every((s) => s.hasPassword), `both links locked: ${JSON.stringify(live.map((s) => s.hasPassword))}`);
await api("DELETE", `/api/shares/${la.token}`);
assert(!(await api("GET", "/api/shares")).json.some((s) => s.targetId === a.id) && lb.token !== la.token, "both links off");

// Clean up.
await api("DELETE", `/api/packs/${pack?.id}`);
const left = (await library()).filter((x) => !x.parentId);
for (let i = 0; i < left.length; i += 10) await Promise.all(left.slice(i, i + 10).map((x) => api("DELETE", `/api/tracks/${x.id}`)));
assert((await library()).length === 0, "cleanup");
console.log(`smoke-edges: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
