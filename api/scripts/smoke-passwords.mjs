// Smoke test: changing a password, and setting a new one with an emailed code.
// Usage: node scripts/smoke-passwords.mjs [baseUrl] [d1-id]   (local only: puts its own code into the
// local database, since nothing sends email there; signs it with MEDIA_SECRET from .dev.vars)
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:8788";
const DB = process.argv[3] ?? "71fe079c-8020-4bf8-b58d-569288f3c0f5";
const SECRET = readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/^MEDIA_SECRET\s*=\s*"?([^"\n]*)"?/m)[1];
let passed = 0;
function assert(cond, msg) {
	if (!cond) throw new Error(`FAIL: ${msg}`);
	passed++;
}
const sql = (q) => execFileSync("cf", ["d1", "raw", DB, "--local", "--sql", q], { stdio: ["ignore", "pipe", "pipe"] });
async function api(method, path, body, token) {
	const headers = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
	const res = await fetch(BASE + path, { method, headers, body: body && JSON.stringify(body) });
	const text = await res.text();
	return { status: res.status, json: text ? JSON.parse(text) : null };
}
const email = `smoke-pw-${Date.now()}@example.com`;
const [first, second, third, fourth] = ["one", "two", "three", "four"].map((w) => `smoke password ${w}`);
const login = (password) => api("POST", "/api/auth/login", { email, password });

let r = await api("POST", "/api/auth/signup", { email, password: first });
assert(r.status === 201 && r.json.user.hasPassword === true, "signup has a password");
const here = r.json.token;
const userId = r.json.user.id;
const other = (await login(first)).json.token;

// Changing it while signed in.
r = await api("POST", "/api/me/password", { currentPassword: "not this one", password: second }, here);
assert(r.status === 403 && r.json.error === "wrong_password", `wrong current: ${r.status}`);
r = await api("POST", "/api/me/password", { password: second }, here);
assert(r.status === 403, "being signed in alone isn't enough");
r = await api("POST", "/api/me/password", { identityToken: "x".repeat(20) + ".y.z", password: second }, here);
assert(r.status === 403 && r.json.error === "invalid_apple_token", "made-up Apple token");
r = await api("POST", "/api/me/password", { currentPassword: first, password: "short" }, here);
assert(r.status === 400, "too short");
assert((await api("GET", "/api/me", undefined, other)).status === 200, "nothing changed so far");
r = await api("POST", "/api/me/password", { currentPassword: first, password: second }, here);
assert(r.status === 200 && r.json.id === userId, `changed: ${r.status}`);
assert((await api("GET", "/api/me", undefined, here)).status === 200, "this device stays signed in");
assert((await api("GET", "/api/me", undefined, other)).status === 401, "other devices are signed out");
assert((await login(first)).status === 401 && (await login(second)).status === 200, "only the new password works");
assert((await api("POST", "/api/me/password", { currentPassword: second, password: third })).status === 401, "signed out can't");

// A password made for an account that only had Apple: needs Apple.
sql(`UPDATE users SET password_hash = NULL WHERE id = '${userId}'`);
r = await api("POST", "/api/me/password", { currentPassword: "", password: third }, here);
assert(r.status === 403 && r.json.error === "needs_apple", "no password yet: Apple only");
assert((await api("GET", "/api/me", undefined, here)).json.hasPassword === false, "hasPassword false");

// Forgot: same answer for an address with an account and one without.
const a = await api("POST", "/api/auth/forgot", { email });
const b = await api("POST", "/api/auth/forgot", { email: `nobody-${Date.now()}@example.com` });
assert(a.status === b.status && JSON.stringify(a.json) === JSON.stringify(b.json), "doesn't say who has an account");
assert(a.status === 200 || a.json.error === "email_off", `forgot: ${a.status}`);

let made = 0;
const seed = (code, { age = 0, ttl = 900_000 } = {}) => {
	const t = Date.now() - age + ++made;
	const hash = createHmac("sha256", SECRET).update(`password-reset:${userId}:${code}`).digest("base64url");
	sql(`INSERT INTO password_resets (id, user_id, code_hash, created_at, expires_at) VALUES ('${userId}-${made}', '${userId}', '${hash}', ${t}, ${t + ttl})`);
};
const reset = (code, password = third) => api("POST", "/api/auth/reset", { email, code, password });

assert((await reset("12345678")).status === 400, "no code sent");
seed("11112222", { age: 1_000_000 });
assert((await reset("11112222")).status === 400, "expired");
seed("22223333");
seed("33334444");
assert((await reset("22223333")).status === 400, "an older code stops working");
assert((await reset("33334444", "short")).status === 400, "too short doesn't use the code up");
const [x, y] = await Promise.all([reset("3333 4444"), reset("33334444")]);
assert([x.status, y.status].sort().join() === "200,400", `works exactly once: ${x.status} ${y.status}`);
const back = x.status === 200 ? x.json : y.json;
assert(back.user.id === userId && back.user.hasPassword, "signed in to the same account");
assert((await api("GET", "/api/me", undefined, back.token)).status === 200, "new session works");
assert((await api("GET", "/api/me", undefined, here)).status === 401, "every old session is out");
assert((await login(third)).status === 200, "new password works");

// Guessing: five tries, then even the right code is refused. All at once counts too.
seed("55556666");
await Promise.all(["1", "2", "3", "4", "5", "6", "7"].map((n) => reset(n.repeat(8), fourth)));
assert((await reset("55556666", fourth)).status === 400, "locked after five guesses");
assert((await login(third)).status === 200, "password untouched");

// Changing the password throws away a code that's still around.
seed("77778888");
await api("POST", "/api/me/password", { currentPassword: third, password: fourth }, back.token);
assert((await reset("77778888")).status === 400, "old code dies with a password change");
assert((await reset("1".repeat(8))).status === 400 && (await api("POST", "/api/auth/reset", { email: "no-such@example.com", code: "11112222", password: third })).status === 400, "unknown address looks the same");

console.log(`passwords: ${passed} passed`);
