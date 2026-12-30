// Smoke test: songs that are only on one device, in collections.
// Usage: node scripts/smoke-device-songs.mjs [baseUrl]
const BASE = process.argv[2] ?? "http://localhost:8788";
let passed = 0;
function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}
let token;
async function api(method, path, body, as = token) {
	const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(as ? { authorization: `Bearer ${as}` } : {}) }, body: body && JSON.stringify(body) });
	const text = await res.text();
	return { status: res.status, json: text ? JSON.parse(text) : null };
}
const signup = async (n) => (await api("POST", "/api/auth/signup", { email: `smoke-ds-${Date.now()}-${n}@example.com`, password: "smoke password one" }, null)).json.token;
token = await signup("a");
const stranger = await signup("b");

const wav = (hz) => {
	const n = 8000;
	const b = Buffer.alloc(44 + n * 2);
	b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
	b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
	for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((i * hz * 6.283) / 8000)), 44 + i * 2);
	return b;
};
async function song(name, hz) {
	const file = wav(hz);
	const up = (await api("POST", "/api/uploads", { filename: `${name}.wav`, sizeBytes: file.length, mime: "audio/wav", forceNewTrack: true })).json;
	const part = await (await fetch(`${BASE}/api/uploads/${up.versionId}/parts/1`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: file })).json();
	return (await api("POST", `/api/uploads/${up.versionId}/complete`, { parts: [{ partNumber: 1, etag: part.etag }], durationMs: 1000 })).json;
}
const [a, b, c] = [await song("Alpha", 200), await song("Beta", 300), await song("Gamma", 400)];
const phone = { deviceId: "phone1", deviceName: "Test iPhone" };
const here = (id, title = id) => ({ id, title, artist: null, durationMs: 1234 });
const library = async (as) => (await api("GET", "/api/library", undefined, as)).json;
const pack = async (id) => (await library()).packs.find((p) => p.id === id);

let r = await api("POST", "/api/packs", { name: "Mixed", order: [a.id, "local-song1", b.id], songs: { ...phone, list: [here("local-song1", "On the phone"), here("local-unasked")] } });
assert(r.status === 201 && r.json.order.join() === [a.id, "local-song1", b.id].join(), `in its place: ${JSON.stringify(r.json)}`);
assert(r.json.trackIds.join() === [a.id, b.id].join(), "older apps only hear about the cloud ones");
const id = r.json.id;
let lib = await library();
assert(lib.deviceSongs.length === 1 && lib.deviceSongs[0].title === "On the phone" && lib.deviceSongs[0].deviceName === "Test iPhone", "says what it is and where; nothing about others");
assert((await library(stranger)).deviceSongs.length === 0, "only for its owner");

assert((await api("PATCH", `/api/packs/${id}`, { order: [a.id, "local-nobody"] })).status === 400, "unknown ones are refused");
assert((await api("POST", "/api/packs", { name: "x", order: ["local-song1"] }, stranger)).status === 400, "not in someone else's collection");

// An app from before this reorders and adds: the phone's song stays.
r = await api("PATCH", `/api/packs/${id}`, { trackIds: [b.id, a.id, c.id] });
assert(r.json.order.join() === [b.id, "local-song1", a.id, c.id].join(), `kept its place: ${r.json.order}`);
r = await api("PATCH", `/api/packs/${id}`, { trackIds: [] });
assert(r.json.order.join() === "local-song1", "even in an emptied one");

// From another device, that only knows its id.
r = await api("PATCH", `/api/packs/${id}`, { order: [a.id, b.id, "local-song1"] });
assert(r.json.order.at(-1) === "local-song1", "any device can move it");

// Renamed, deleted there, put back.
await api("PUT", "/api/device-songs", { ...phone, deviceName: "New name", songs: [here("local-song1", "Renamed"), here("local-song2")] });
lib = await library();
assert(lib.deviceSongs.length === 1 && lib.deviceSongs[0].title === "Renamed" && lib.deviceSongs[0].deviceName === "New name", "follows its name");
await api("PUT", "/api/device-songs", { deviceId: "other", deviceName: "Other", songs: [here("local-song1", "Hijacked")] });
assert((await library()).deviceSongs[0]?.title === "Renamed", "only its own device speaks for it");
await api("PUT", "/api/device-songs", { ...phone, songs: [{ ...here("local-song1", "Renamed"), hidden: true }] });
assert((await pack(id)).order.join() === [a.id, b.id].join() && (await library()).deviceSongs[0].hidden === true, "deleted there: out of sight");
await api("PATCH", `/api/packs/${id}`, { order: [b.id, a.id] });
await api("PUT", "/api/device-songs", { ...phone, songs: [here("local-song1", "Renamed")] });
assert((await pack(id)).order.includes("local-song1"), "put back: in its collection again");

// To the cloud, and onto a device.
await api("PATCH", `/api/packs/${id}`, { order: [a.id, "local-song1", b.id] });
r = await api("POST", "/api/device-songs/replace", { from: "local-song1", to: c.id });
assert(r.json.packs.find((p) => p.id === id).order.join() === [a.id, c.id, b.id].join(), "uploaded: the cloud song takes its place");
assert(!(await library()).deviceSongs.length, "and nothing is left of the other");
r = await api("POST", "/api/device-songs/replace", { from: a.id, to: "local-alfa", song: { ...here("local-alfa", "Alpha"), ...phone } });
assert(r.json.packs.find((p) => p.id === id).order.join() === ["local-alfa", c.id, b.id].join(), "kept only on a device: still first");
await api("DELETE", `/api/tracks/${a.id}`);
assert((await pack(id)).order.join() === ["local-alfa", c.id, b.id].join(), "the cloud copy deleted: still there");
r = await api("POST", "/api/device-songs/replace", { from: "local-alfa", to: b.id }, stranger);
assert(r.status === 400, "not with someone else's");
r = await api("POST", "/api/device-songs/replace", { from: "local-zzzz", to: "local-yyyy", song: { ...here("local-yyyy"), ...phone } });
assert(r.status === 200 && !(await library()).deviceSongs.some((s) => s.id === "local-yyyy"), "in no collection: nothing is kept");

// A listener only gets what's in the cloud.
const share = (await api("POST", "/api/shares", { kind: "pack", targetId: id })).json;
const open = (await api("GET", `/api/public/shares/${share.token}`, undefined, null)).json;
assert(!JSON.stringify(open).includes("local-alfa") && JSON.stringify(open).includes(c.id), "share pages leave it out");

await api("PATCH", `/api/packs/${id}`, { order: [c.id, b.id] });
assert(!(await library()).deviceSongs.length, "taken out by hand: forgotten");
await api("PATCH", `/api/packs/${id}`, { order: [c.id, "local-delta"], songs: { ...phone, list: [here("local-delta")] } });
await api("DELETE", `/api/packs/${id}`);
assert(!(await library()).deviceSongs.length, "the collection deleted: forgotten");
await api("POST", "/api/me/delete", { password: "smoke password one", currentPassword: "smoke password one" });
await api("POST", "/api/me/delete", { password: "smoke password one", currentPassword: "smoke password one" }, stranger);
console.log(`OK: ${passed} checks passed`);
