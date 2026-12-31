// Smoke test: limits on trying passwords and signing up, confirming an address, storage limits, deleting an account.
// Usage: node scripts/smoke-accounts.mjs [baseUrl] [d1-id]   (local only: looks into the local database)
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:8788";
const DB = process.argv[3] ?? "71fe079c-8020-4bf8-b58d-569288f3c0f5";
if (!/^http:\/\/localhost:/.test(BASE)) throw new Error("local only");
const SECRET = readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/^MEDIA_SECRET\s*=\s*"?([^"\n]*)"?/m)[1];
let passed = 0;
function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}
const sql = (q) => execFileSync("cf", ["d1", "raw", DB, "--local", "--sql", q], { stdio: ["ignore", "pipe", "pipe"] }).toString();
const count = (table, where) => Number(sql(`SELECT 'n=' || COUNT(*) AS n FROM ${table} WHERE ${where}`).match(/n=(\d+)/)[1]);
async function api(method, path, body, { token, ip, raw } = {}) {
	const headers = { ...(raw ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(ip ? { "cf-connecting-ip": ip } : {}) };
	const res = await fetch(BASE + path, { method, headers, body: raw ?? (body && JSON.stringify(body)) });
	const text = await res.text();
	return { status: res.status, json: text ? JSON.parse(text) : null };
}
const run = Date.now();
const mail = (n) => `smoke-acc-${run}-${n}@example.com`;
const pw = "smoke password one";
const net = `2001:db8:${(run % 65535).toString(16)}:${Math.floor(Math.random() * 65535).toString(16)}`;
const place = (n) => `198.51.${Math.floor(run / 1000) % 250}.${n}`;

// Signing up: five a day from one place, and an IPv6 network is one place.
const ups = [];
for (let i = 0; i < 6; i++) ups.push(await api("POST", "/api/auth/signup", { email: mail(i), password: pw }, { ip: `${net}::${i + 1}` }));
assert(ups.slice(0, 5).every((r) => r.status === 201), `five accounts: ${ups.map((r) => r.status)}`);
assert(ups[5].status === 429 && /Too many tries/.test(ups[5].json.message), `the sixth is refused: ${ups[5].status}`);
assert((await api("POST", "/api/auth/signup", { email: mail("x"), password: pw }, { ip: place(1) })).status === 201, "another place can");
const { token, user } = ups[0].json;
assert(user.confirmEmail === false && user.storageLimit === 1024 ** 3, "new: 1 GB, and nothing to confirm while email is off");

// Guessing passwords.
const login = (password, ip, email = mail(0)) => api("POST", "/api/auth/login", { email, password }, { ip });
const tries = await Promise.all(Array.from({ length: 14 }, () => login("not this one", place(2))));
assert(tries.filter((r) => r.status === 401).length === 10 && tries.filter((r) => r.status === 429).length === 4, `ten tries, all at once: ${tries.map((r) => r.status)}`);
assert((await login(pw, place(2))).status === 429, "then even the right one waits");
assert((await login(pw, place(3))).status === 200, "the owner still gets in from elsewhere");
for (let i = 0; i < 12; i++) assert((await login(pw, place(4))).status === 200, "signing in often is fine");
for (let i = 0; i < 9; i++) await login("not this one", place(5));
assert((await login(pw, place(5))).status === 200 && (await login("no", place(5))).status === 401, "getting it right starts the count again");

// Typing the current password while signed in.
const asked = [];
for (let i = 0; i < 12; i++) asked.push((await api("POST", "/api/me/password", { currentPassword: "nope", password: pw }, { token: ups[1].json.token })).status);
assert(asked.filter((s) => s === 403).length === 10 && asked[11] === 429, `current password: ${asked}`);

// Confirming the address.
const seed = (kind, code, id = user.id) => {
	const hash = createHmac("sha256", SECRET).update(`${kind === "reset" ? "password-reset" : "confirm-email"}:${id}:${code}`).digest("base64url");
	sql(`INSERT INTO password_resets (id, user_id, code_hash, created_at, expires_at, kind) VALUES ('${id}-${kind}-${code}', '${id}', '${hash}', ${Date.now()}, ${Date.now() + 900000}, '${kind}')`);
};
seed("reset", "11112222");
assert((await api("POST", "/api/me/confirm", { code: "11112222" }, { token })).status === 400, "a password code doesn't confirm");
seed("confirm", "33334444");
assert((await api("POST", "/api/auth/reset", { email: mail(0), code: "33334444", password: pw })).status === 400, "a confirming code doesn't change the password");
const ok = await api("POST", "/api/me/confirm", { code: "3333 4444" }, { token });
assert(ok.status === 200 && ok.json.storageLimit === 1024 ** 3, `confirmed: still 1 GB (${ok.status})`);

// Room. Said beforehand, and a part that wasn't announced isn't taken.
const small = ups[2].json;
const up = (sizeBytes, filename = "Big.wav", t = small.token) => api("POST", "/api/uploads", { filename, sizeBytes, mime: "audio/wav" }, { token: t });
const half = 512 * 1024 ** 2;
const firstHalf = await up(half);
assert(firstHalf.status === 201, "half of it fits");
const tooBig = await up(600 * 1024 ** 2, "Too big.wav");
assert(tooBig.status === 403 && /this is 600 MB, and 512 MB of your 1 GB is left/.test(tooBig.json.message), `says what's left: ${tooBig.json.message}`);
const race = await Promise.all(Array.from({ length: 6 }, (_, i) => up(half, `At once ${i}.wav`)));
assert(race.filter((r) => r.status === 201).length === 1 && race.filter((r) => r.json.error === "storage_full").length === 5, `six at once, room for one: ${race.map((r) => r.status)}`);
const use = (t) => api("GET", "/api/me/storage", undefined, { token: t });
let u = (await use(small.token)).json;
assert(u.used === 1024 ** 3 && u.limit === 1024 ** 3, `and it says so: ${JSON.stringify(u)}`);
const full = await up(10, "One more.wav");
assert(full.status === 403 && full.json.error === "storage_full" && /storage is full \(1 GB\)/.test(full.json.message), `then it's full: ${full.json.message}`);
const image = (id, bytes) => fetch(`${BASE}/api/tracks/${id}/cover`, { method: "PUT", headers: { authorization: `Bearer ${small.token}`, "content-type": "image/png" }, body: new Uint8Array(bytes) });
assert((await image(firstHalf.json.trackId, 5000)).status === 403, "no cover either");
// One that was left halfway: the same file again takes its place, and after a week it doesn't count.
sql(`UPDATE track_versions SET started_at = started_at - 700000 WHERE id = '${firstHalf.json.versionId}'`);
const again = await up(half);
assert(again.status === 201 && (await use(small.token)).json.used === 1024 ** 3, `the same file again: ${again.status}`);
sql(`UPDATE track_versions SET started_at = started_at - ${8 * 86400000} WHERE id = '${again.json.versionId}'`);
u = (await use(small.token)).json;
assert(u.used === half, `an old one doesn't count: ${u.used}`);
const painted = await image(again.json.trackId, 5000);
u = (await use(small.token)).json;
assert(painted.status !== 403 && u.used === half + 5000, `covers do: ${painted.status} ${u.used - half}`);
assert((await image(again.json.trackId, 7000)).status !== 403, "another cover");
for (let i = 0; i < 20 && (await use(small.token)).json.used !== half + 7000; i++) await new Promise((r) => setTimeout(r, 100));
assert((await use(small.token)).json.used === half + 7000, "instead of the first");
const fat = await fetch(`${BASE}/api/uploads/${(await up(3, "Small.wav")).json.versionId}/parts/1`, { method: "PUT", headers: { authorization: `Bearer ${small.token}` }, body: "far more than it said" });
assert(fat.status === 413, `a part bigger than announced: ${fat.status}`);
sql(`UPDATE users SET storage_limit = -1 WHERE id = '${small.user.id}'`);
assert((await up(3 * 1024 ** 3, "One more.wav")).status === 201 && (await use(small.token)).json.limit === null, "accounts from before have no limit");
const tiny = await up(3, "Tiny.wav", token);
const part = (n) => api("PUT", `/api/uploads/${tiny.json.versionId}/parts/${n}`, null, { token, raw: "abc" });
assert((await part(2)).status === 400, "no more parts than the file has");
const p1 = await part(1);
assert(p1.status === 200, `the part itself: ${p1.status}`);

// Deleting the account.
const done = await api("POST", `/api/uploads/${tiny.json.versionId}/complete`, { parts: [p1.json] }, { token });
assert(done.status === 200, `uploaded: ${done.status}`);
const url = done.json.currentVersion.url;
const get = async (u) => (await fetch(BASE + new URL(u).pathname + new URL(u).search)).status;
assert((await get(url)) === 200, "the file is there");
await api("POST", "/api/notes", { trackId: done.json.id, atMs: 0, body: "hi" }, { token });
await api("POST", "/api/packs", { name: "Pack", trackIds: [done.json.id] }, { token });
await api("POST", "/api/shares", { kind: "track", targetId: done.json.id }, { token });
assert((await api("POST", "/api/me/delete", {}, { token })).status === 403, "being signed in alone isn't enough");
assert((await api("POST", "/api/me/delete", { currentPassword: "nope" }, { token })).status === 403, "wrong password");
assert((await get(url)) === 200, "nothing gone yet");
assert((await api("POST", "/api/me/delete", { currentPassword: pw }, { token })).status === 204, "deleted");
assert((await get(url)) === 404, "the file is gone");
assert((await api("GET", "/api/me", undefined, { token })).status === 401 && (await login(pw, place(6))).status === 401, "nobody can sign in to it");
for (const t of ["sessions", "tracks", "track_versions", "notes", "packs", "shares", "password_resets"]) assert(count(t, `user_id = '${user.id}'`) === 0, `nothing left in ${t}`);
assert(count("users", `id = '${small.user.id}'`) === 1, "other accounts stay");
assert((await api("GET", "/api/library", undefined, { token: small.token })).status === 200, "and still work");

console.log(`accounts: ${passed} passed`);
