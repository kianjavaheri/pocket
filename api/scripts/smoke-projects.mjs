// Smoke test: the editor's projects on several devices, and the files they need.
// Usage: node scripts/smoke-projects.mjs [baseUrl]   (local only: makes throwaway accounts)
const BASE = process.argv[2] ?? "http://localhost:8788";
if (!/^http:\/\/localhost:/.test(BASE)) throw new Error("local only");
let passed = 0;
function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}
const api = async (method, path, body, token) => {
	const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
	const text = await res.text();
	return { status: res.status, json: text ? JSON.parse(text) : null };
};
const password = crypto.randomUUID();
const signup = async () => (await api("POST", "/api/auth/signup", { email: `proj-${crypto.randomUUID()}@example.com`, password })).json.token;
const [me, other] = await Promise.all([signup(), signup()]);
const list = async (t = me) => (await api("GET", "/api/projects", undefined, t)).json;
const put = (id, base, mark, sources, t = me) => api("PUT", `/api/projects/${id}`, { base, mark, data: JSON.stringify({ mark }), sources }, t);
const send = async (id, bytes, t = me, size = bytes.length) => {
	const init = await api("POST", "/api/project-files", { id, sizeBytes: size }, t);
	if (init.json.ready || init.status >= 400) return init;
	const part = await (await fetch(`${BASE}/api/project-files/${id}/parts/1`, { method: "PUT", headers: { authorization: `Bearer ${t}` }, body: bytes })).json();
	return api("POST", `/api/project-files/${id}/complete`, { parts: [{ partNumber: 1, etag: part.etag }] }, t);
};
const beep = crypto.getRandomValues(new Uint8Array(5000));

assert((await list()).length === 0, "none at first");
let r = await put("p1", 0, "a", [{ id: "s1" }]);
assert(r.status === 409 && r.json.error === "files_missing" && r.json.missing[0] === "s1", "its files come first");
assert((await send("s1", beep, me, 9999)).status === 400, "a file that came in short doesn't count");
assert((await send("s1", beep)).status === 204, "file sent");
assert((await api("POST", "/api/project-files", { id: "s1", sizeBytes: 5 }, me)).json.ready, "and not needed again");
r = await put("p1", 0, "a", [{ id: "s1" }]);
assert(r.status === 200 && r.json.rev === 1, "saved");
let [p] = await list();
assert(p.id === "p1" && p.rev === 1 && p.mark === "a" && !p.missing.length, "in the list");
assert((await api("GET", "/api/projects/p1", undefined, me)).json.data.mark === "a", "another device gets it");
const { url } = (await api("GET", "/api/project-files/s1", undefined, me)).json;
assert(Buffer.from(await (await fetch(url)).arrayBuffer()).equals(Buffer.from(beep)), "with its file, byte for byte");
assert((await api("GET", "/api/library", undefined, me)).json.projectBytes === 5000, "counted as storage");

const both = await Promise.all([put("p1", 1, "mac", [{ id: "s1" }]), put("p1", 1, "phone", [{ id: "s1" }])]);
assert(both.map((x) => x.status).sort().join() === "200,409", "two devices at once: one goes on, the other hears about it");
assert((await put("p1", 0, "x", [])).status === 409 && (await put("nope", 3, "x", [])).status === 409, "never over something it doesn't know");

// Songs from the library aren't stored twice.
const up = (await api("POST", "/api/uploads", { filename: "Beat.wav", sizeBytes: 100, mime: "audio/wav" }, me)).json;
const part = await (await fetch(`${BASE}/api/uploads/${up.versionId}/parts/1`, { method: "PUT", headers: { authorization: `Bearer ${me}` }, body: new Uint8Array(100) })).json();
const song = (await api("POST", `/api/uploads/${up.versionId}/complete`, { parts: [{ partNumber: 1, etag: part.etag }], durationMs: 1000 }, me)).json;
assert((await put("p2", 0, "b", [{ id: "s1" }, { id: "s2", version: up.versionId }])).status === 200, "a song in the library is there already");
await api("DELETE", `/api/tracks/${song.id}`, undefined, me);
p = (await list()).find((x) => x.id === "p2");
assert(p.missing.join() === "s2", "the song is deleted: its file is asked for");
assert((await send("s2", beep)).status === 204 && !(await list()).some((x) => x.missing.length), "and then kept for the project");

// Other people
assert((await list(other)).length === 0 && (await api("GET", "/api/projects/p1", undefined, other)).status === 404 && (await api("GET", "/api/project-files/s1", undefined, other)).status === 404, "nobody else sees it");
assert((await put("p1", 0, "theirs", [], other)).status === 200 && (await list()).find((x) => x.id === "p1").mark !== "theirs", "the same id elsewhere is another project");
assert((await put("p3", 0, "x", [{ id: "s1" }], other)).status === 409, "nor uses its files");
assert((await api("PUT", "/api/projects/bad%20id", { base: 0, mark: "", data: "{}", sources: [] }, me)).status === 400 && (await api("PUT", "/api/projects/p9", { base: 0, mark: "", data: "{", sources: [] }, me)).status === 400, "nonsense is refused");

// Cleaning up
await api("DELETE", "/api/projects/p1", undefined, me);
assert((await api("GET", "/api/project-files/s1", undefined, me)).status === 200, "a file another project uses stays");
await put("p2", 1, "c", [{ id: "s2" }]);
await new Promise((ok) => setTimeout(ok, 300));
assert((await api("GET", "/api/project-files/s1", undefined, me)).status === 404 && (await fetch(url)).status === 404, "taken out of the last one: gone");
await api("DELETE", "/api/projects/p2", undefined, me);
assert((await list()).length === 0 && (await api("GET", "/api/project-files/s2", undefined, me)).status === 404, "deleted with its file");
await api("DELETE", "/api/projects/p2", undefined, me);
for (const t of [me, other]) assert((await api("POST", "/api/me/delete", { currentPassword: password }, t)).status < 300, "account deleted");
console.log(`OK: ${passed} checks passed`);
