// Smoke test: word of comments on shared links.
// Usage: node scripts/smoke-comments.mjs [baseUrl]   (local only: makes throwaway accounts)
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
const signup = async () => (await api("POST", "/api/auth/signup", { email: `news-${crypto.randomUUID()}@example.com`, password })).json.token;
const [me, other] = await Promise.all([signup(), signup()]);
const up = (await api("POST", "/api/uploads", { filename: "News.wav", sizeBytes: 100, mime: "audio/wav" }, me)).json;
const part = await (await fetch(`${BASE}/api/uploads/${up.versionId}/parts/1`, { method: "PUT", headers: { authorization: `Bearer ${me}` }, body: new Uint8Array(100) })).json();
const song = (await api("POST", `/api/uploads/${up.versionId}/complete`, { parts: [{ partNumber: 1, etag: part.etag }], durationMs: 1000 }, me)).json;
const link = (await api("POST", "/api/shares", { kind: "track", targetId: song.id }, me)).json;

const open = async (token, hello) => {
	const ws = new WebSocket(`${BASE.replace("http", "ws")}/api/live?token=${token}&client=${crypto.randomUUID()}`);
	const got = [];
	ws.onmessage = (e) => got.push(JSON.parse(e.data));
	await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
	if (hello) ws.send(JSON.stringify({ type: "hello", device: { id: "x", name: "Mac", kind: "computer" }, now: null }));
	return { ws, news: () => got.filter((m) => m.type === "comment"), got };
};
const [mac, old, stranger] = await Promise.all([open(me, true), open(me, false), open(other, true)]);
await new Promise((r) => setTimeout(r, 200));
assert((await api("GET", "/api/notes/comments", undefined, me)).json.items.length === 0, "none at first");
await api("POST", "/api/notes", { trackId: song.id, versionId: null, atMs: 5, body: "my own" }, me);
assert((await api("POST", `/api/public/shares/${link.token}/comments`, { trackId: song.id, atMs: 400, name: "Zack", body: "love the drop" })).status === 201, "a listener comments");
await new Promise((r) => setTimeout(r, 400));
const [n] = mac.news();
assert(n && n.name === "Zack" && n.title === "News" && n.text === "love the drop" && n.trackId === song.id, `told right away: ${JSON.stringify(n)}`);
assert(!old.news().length && old.got.some((m) => m.type === "changed"), "an older app only hears that something changed");
assert(!stranger.news().length, "nobody else hears it");
let list = (await api("GET", "/api/notes/comments", undefined, me)).json;
assert(list.items.length === 1 && list.items[0].id === n.id && list.seenAt < list.items[0].createdAt, "in the list, new; own notes aren't");
await api("POST", "/api/notes/comments/seen", { at: list.items[0].createdAt }, me);
await api("POST", "/api/notes/comments/seen", { at: 5 }, me);
list = (await api("GET", "/api/notes/comments", undefined, me)).json;
assert(list.seenAt === list.items[0].createdAt, "seen, and never less seen than before");
assert((await api("GET", "/api/notes/comments", undefined, other)).json.items.length === 0, "someone else's list is theirs");

// --- what people with the link see, and answers both ways
const pub = (token, path, body) => api("POST", `/api/public/shares/${token}/${path}`, body);
const seen = async (mine = [], token = link.token) => (await pub(token, "notes", { mine })).json.map((x) => x.body).sort().join();
const zack = n.id;
assert(link.showNotes === false && link.ab === null, "a link doesn't show comments by itself");
assert((await seen()) === "", "nothing to see for others");
assert((await seen([zack])) === "love the drop", "but what you wrote yourself");
let r = await api("POST", "/api/notes", { trackId: song.id, atMs: 0, body: "thanks!", parentId: zack }, me);
assert(r.status === 201 && r.json.parentId === zack && r.json.atMs === 400 && r.json.kind === "comment", `the owner answers: ${JSON.stringify(r.json)}`);
const thanks = r.json.id;
assert((await seen([zack])) === "love the drop,thanks!", "and the one who wrote it sees that");
list = (await api("GET", "/api/notes/comments", undefined, me)).json;
assert(list.items.length === 1 && list.threads.map((x) => x.body).join() === "love the drop,thanks!", `the owner gets the whole conversation, and only those: ${list.threads.map((x) => x.body)}`);
assert((await api("GET", "/api/notes/comments", undefined, other)).json.threads.length === 0, "nobody else does");
const [own] = (await api("GET", `/api/notes?trackId=${song.id}`, undefined, me)).json.filter((x) => x.body === "my own");
assert((await pub(link.token, "comments", { trackId: song.id, atMs: 0, name: "Zack", body: "sneaky", parentId: own.id })).status === 404, "no answering what isn't shown");
r = await pub(link.token, "comments", { trackId: song.id, atMs: 0, name: "Zack", body: "any time", parentId: thanks });
assert(r.status === 201 && r.json.id, "they answer the answer");
assert((await api("GET", `/api/notes?trackId=${song.id}`, undefined, me)).json.find((x) => x.body === "any time").parentId === zack, "which goes in the same row");
const todo = (await api("POST", "/api/notes", { trackId: song.id, atMs: 7, body: "fix the snare", kind: "todo" }, me)).json;
r = await api("PATCH", `/api/shares/${link.token}`, { showNotes: true }, me);
assert(r.json.showNotes, "comments on show");
assert((await seen()) === "any time,fix the snare,love the drop,my own,thanks!", `everything: ${await seen()}`);
await api("PATCH", `/api/notes/${todo.id}`, { done: true }, me);
assert(!(await seen()).includes("snare"), "not a to-do that's done");
assert((await pub(link.token, "comments", { trackId: song.id, atMs: 0, name: "Ann", body: "I like it", parentId: own.id })).status === 201, "and it can be answered");
await api("PATCH", `/api/notes/${zack}`, { atMs: 900 }, me);
assert((await pub(link.token, "notes", { mine: [] })).json.filter((x) => x.parentId === zack).every((x) => x.atMs === 900), "answers move along");
await api("DELETE", `/api/notes/${zack}`, undefined, me);
assert((await seen()) === "I like it,my own", `deleted with its answers: ${await seen()}`);

// --- about the whole song, and what the page says about the link
const whole = await pub(link.token, "comments", { trackId: song.id, general: true, atMs: 700, name: "Ann", body: "great mood" });
assert(whole.status === 201, "a general note");
r = (await pub(link.token, "notes", { mine: [] })).json;
assert(r.find((x) => x.body === "great mood").general === true && r.find((x) => x.body === "great mood").atMs === 0 && r.find((x) => x.body === "my own").general === false, "it has no moment");
r = await api("POST", "/api/notes", { trackId: song.id, atMs: 0, body: "cheers", parentId: whole.json.id }, me);
assert(r.json.general === true, "and neither has the answer");
assert((await api("GET", "/api/notes/comments", undefined, me)).json.items.find((x) => x.body === "great mood").general === true, "the owner sees which kind it is");
await api("PATCH", `/api/tracks/${song.id}`, { producer: "Tsubi, Ann" }, me);
r = (await api("GET", `/api/public/shares/${link.token}`)).json;
assert(r.tracks[0].producer === "Tsubi, Ann" && r.tracks[0].version === null && r.tracks[0].name === "News" && r.createdAt === link.createdAt && r.expiresAt === null, `who made it, and no version: ${JSON.stringify(r.tracks[0].version)}`);
const html = () => fetch(`${BASE}/s/${link.token}`).then((x) => x.text());
assert(/Produced by <b>Tsubi, Ann<\/b>/.test(await html()) && !(await html()).includes('class="ver"'), "the page credits the producers");
assert(link.showVersion === false && (await api("PATCH", `/api/shares/${link.token}`, { showVersion: true, expiresInMs: 3600_000 }, me)).json.showVersion, "the version can be shown");
r = (await api("GET", `/api/public/shares/${link.token}`)).json;
assert(r.tracks[0].version === "v1" && r.expiresAt > Date.now() && (await html()).includes('<span class="ver">v1</span>'), "and then it is");

// --- an A/B link
const up2 = (await api("POST", "/api/uploads", { filename: "News.wav", sizeBytes: 90, mime: "audio/wav" }, me)).json;
const part2 = await (await fetch(`${BASE}/api/uploads/${up2.versionId}/parts/1`, { method: "PUT", headers: { authorization: `Bearer ${me}` }, body: new Uint8Array(90).fill(3) })).json();
await api("POST", `/api/uploads/${up2.versionId}/complete`, { parts: [{ partNumber: 1, etag: part2.etag }], durationMs: 1200 }, me);
const pair = [up2.versionId, up.versionId];
r = await api("POST", "/api/shares", { kind: "track", targetId: song.id, ab: pair }, me);
const ab = r.json;
assert(r.status === 201 && ab.token !== link.token && ab.ab.join() === pair.join(), "a link of its own");
assert((await api("POST", "/api/shares", { kind: "track", targetId: song.id, ab: pair }, me)).json.token === ab.token, "the same one the next time");
assert((await api("POST", "/api/shares", { kind: "track", targetId: song.id }, me)).json.token === link.token, "the song's own link is still that");
assert((await api("POST", "/api/shares", { kind: "track", targetId: song.id, ab: [up.versionId, up.versionId] }, me)).status === 400, "not one with itself");
assert((await api("POST", "/api/shares", { kind: "track", targetId: song.id, ab: [up.versionId, crypto.randomUUID()] }, me)).status === 400, "only files of the song");
const both = (await api("GET", `/api/public/shares/${ab.token}`)).json;
assert(both.ab && both.tracks.map((t) => t.versionId).join() === pair.join() && both.tracks.map((t) => t.name).join() === "v2,v1", `A and B: ${both.tracks.map((t) => t.name)}`);
const onB = await pub(ab.token, "comments", { trackId: song.id, versionId: up.versionId, atMs: 100, name: "Ann", body: "B wins" });
assert((await pub(ab.token, "notes", { mine: [onB.json.id] })).json[0].versionId === up.versionId, "a comment is about the one that was on");
assert((await pub(ab.token, "notes", { mine: [whole.json.id] })).json.some((x) => x.body === "great mood"), "a general note stays when there's a new version");
assert((await fetch(`${BASE}/s/${ab.token}`).then((x) => x.text())).includes('aria-label="Which one you hear"'), "the page has the switch");
await api("DELETE", `/api/shares/${ab.token}`, undefined, me);
assert((await api("GET", `/api/public/shares/${ab.token}`)).status === 404 && (await api("GET", `/api/public/shares/${link.token}`)).status === 200, "turning one off leaves the other");

for (const x of [mac, old, stranger]) x.ws.close();
for (const t of [me, other]) await api("POST", "/api/me/delete", { currentPassword: password }, t);
console.log(`OK: ${passed} checks passed`);
