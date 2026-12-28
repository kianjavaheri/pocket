// Smoke test for devices finding each other over the live connection, and passing messages.
// Usage: node scripts/smoke-devices.mjs [baseUrl]   (local only: makes throwaway accounts)
const BASE = process.argv[2] ?? "http://localhost:8788";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(BASE)) throw new Error("local only");
let passed = 0;
let failed = 0;
const assert = (cond, msg, got) => (cond ? passed++ : (failed++, console.log(`FAIL: ${msg}`, got === undefined ? "" : JSON.stringify(got))));
const signup = async () => {
	const r = await fetch(`${BASE}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `dev-${crypto.randomUUID()}@example.com`, password: crypto.randomUUID() }) });
	return (await r.json()).token;
};
const open = async (token, client, device, now = null) => {
	const ws = new WebSocket(`${BASE.replace("http", "ws")}/api/live?token=${token}&client=${client}`);
	const got = [];
	ws.onmessage = (e) => got.push(e.data === "pong" ? "pong" : JSON.parse(e.data));
	await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
	const send = (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m));
	if (device) send({ type: "hello", device, now });
	return { ws, got, send, list: () => got.filter((m) => m.type === "devices").at(-1)?.devices };
};
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const names = (d) => d?.map((x) => x.name).sort();

const [mine, theirs] = await Promise.all([signup(), signup()]);
const mac = await open(mine, "c-mac", { id: "mac", name: "MacBook Air", kind: "computer" });
const phone = await open(mine, "c-phone", { id: "phone", name: "iPhone 17", kind: "phone" }, { title: "chowa", playing: true });
const old = await open(mine, "c-old");
const stranger = await open(theirs, "c-stranger", { id: "x", name: "Someone else’s", kind: "computer" });
await wait();
assert(JSON.stringify(names(mac.list())) === '["MacBook Air","iPhone 17"]', "both devices listed", mac.list());
assert(mac.list()?.find((d) => d.client === "c-phone")?.now?.title === "chowa", "with what's playing", mac.list());
assert(JSON.stringify(names(stranger.list())) === '["Someone else’s"]', "another account sees only its own", stranger.list());
assert(!old.got.length, "an older app hears nothing about it", old.got);

mac.send({ type: "to", client: "c-phone", msg: { kind: "watch", n: [1, null] } });
stranger.send({ type: "to", client: "c-phone", msg: { kind: "take" } });
await wait();
const from = phone.got.filter((m) => m.type === "from");
assert(from.length === 1 && from[0].client === "c-mac" && from[0].msg.n[1] === null, "a message gets there, and only from the same account", from);
assert(stranger.got.at(-1)?.type === "gone", "the other account hears there's no such device", stranger.got.at(-1));

phone.send({ type: "now", now: { title: "x".repeat(900), playing: false, extra: "no" } });
await wait();
const now = mac.list()?.find((d) => d.client === "c-phone")?.now;
assert(now?.title.length === 200 && now.playing === false && !("extra" in now), "changes reach the others, cut to size", now);

for (const junk of ["{", "null", "[]", '"x"', "ping", JSON.stringify({ type: "hello" }), JSON.stringify({ type: "to" }), "y".repeat(600_000)]) mac.send(junk);
await wait();
assert(mac.ws.readyState === 1 && mac.got.includes("pong"), "nonsense doesn't break it");
assert(mac.list()?.some((d) => d.name === "Pocket" && d.kind === "browser"), "a nameless device gets a name", mac.list());

// The library still syncs, for old and new apps.
await fetch(`${BASE}/api/tags`, { method: "POST", headers: { authorization: `Bearer ${mine}`, "content-type": "application/json", "x-pocket-client": "c-mac" }, body: JSON.stringify({ name: "smoke", color: "#8B7CF6" }) });
await wait();
assert(old.got.some((m) => m.type === "changed") && phone.got.some((m) => m.type === "changed") && !mac.got.some((m) => m.type === "changed"), "changes still tell everyone but who made them");

phone.ws.close();
await wait(400);
assert(!mac.list()?.some((d) => d.client === "c-phone"), "closing leaves the list", mac.list());
mac.send({ type: "to", client: "c-phone", msg: {} });
await wait();
assert(mac.got.at(-1)?.type === "gone" && mac.got.at(-1).client === "c-phone", "and messages to it come back", mac.got.at(-1));
for (const d of [mac, old, stranger]) d.ws.close();
console.log(`smoke-devices: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
