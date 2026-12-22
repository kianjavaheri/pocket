// Runs ios/BackgroundUploader.swift on this Mac against a local server, through a proxy that can
// drop connections, answer 503, lose answers and slow down. Checks every byte that arrives.
// Needs Xcode and the API on :8788.  Run: node app/modules/pocket-uploads/test/run.mjs
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'http://localhost:8788';
const here = dirname(fileURLToPath(import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'pocket-uploads-'));
const bin = join(work, 'up');
execFileSync('xcrun', ['swiftc', '-O', '-suppress-warnings', '-o', bin, join(here, 'main.swift'), join(here, '../ios/BackgroundUploader.swift')], { stdio: 'inherit' });

/** Called per request: 'drop' (cut the connection), 'lose' (do it, but cut before answering), a status, or nothing. */
let trouble = () => undefined;
let seen = [];
const proxy = http.createServer((req, res) => {
  const what = trouble(req.method, req.url);
  seen.push(`${req.method} ${req.url.replace(/uploads\/[^/]+/, 'uploads/_')}`);
  if (what === 'drop') return void req.once('data', () => req.socket.destroy());
  if (typeof what === 'number') { req.resume(); return void req.on('end', () => res.writeHead(what, { 'content-type': 'application/json' }).end('{"message":"Trouble."}')); }
  const on = http.request(API + req.url, { method: req.method, headers: { ...req.headers, host: 'localhost:8788' } }, (r) => {
    if (what === 'lose') { r.resume(); return void r.on('end', () => req.socket.destroy()); }
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  on.on('error', () => res.destroy());
  req.pipe(on);
});
await new Promise((r) => proxy.listen(0, r));
const url = `http://localhost:${proxy.address().port}`;

const call = async (method, path, body, token) => {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
  return r.status === 204 ? null : r.json();
};
const { token } = await call('POST', '/api/auth/signup', { email: `up-${Date.now()}@example.com`, password: randomBytes(12).toString('hex'), deviceName: 'test' });

let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const sums = {};
const file = (name, mb) => {
  const bytes = randomBytes(Math.round(mb * 1024 * 1024));
  sums[name] = createHash('sha256').update(bytes).digest('hex');
  const p = join(work, name);
  writeFileSync(p, bytes);
  return p;
};
const run = (dir, ...args) =>
  new Promise((done) => {
    const p = spawn(bin, [dir, url, token, ...args]);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.pipe(process.stderr);
    p.on('close', (code) => done({ code, jobs: out ? JSON.parse(out).sort((a, b) => a.id.localeCompare(b.id)) : [] }));
  });
const stored = async (name) => {
  const { tracks } = await call('GET', '/api/library', undefined, token);
  const v = tracks.map((t) => t.currentVersion).find((x) => x?.filename === name);
  if (!v) return 'missing';
  const bytes = Buffer.from(await (await fetch(v.url)).arrayBuffer());
  return createHash('sha256').update(bytes).digest('hex') === sums[name] ? `ok ${v.durationMs}` : 'different';
};
const states = (r) => r.jobs.map((j) => j.state);
const count = (re) => seen.filter((x) => re.test(x)).length;

// Several files at once: one in parts, others whole.
let dir = join(work, 'a');
let r = await run(dir, 'start', '0', file('Amber.wav', 40), file('Birch.wav', 2), file('Cedar.wav', 0.01));
is('at once: done', states(r), ['done', 'done', 'done']);
is('at once: answers kept', r.jobs.every((j) => j.answer), true);
is('at once: progress reached the end', r.jobs.map((j) => j.most === j.size), [true, true, true]);
is('at once: bytes', [await stored('Amber.wav'), await stored('Birch.wav'), await stored('Cedar.wav')], ['ok 1234', 'ok 1234', 'ok 1234']);
is('at once: no repeats', [count(/parts/), count(/complete/)], [5, 3]);
is('parts cleaned up', readdirSync(dir).filter((x) => x.endsWith('.parts')), []);
r = await run(dir, 'remove');
is('forgotten', [r.jobs, readdirSync(dir)], [[], []]);

// Dropped connections and a server in trouble.
seen = [];
let n = 0;
trouble = (m, u) => (/parts\/2/.test(u) && n++ < 2 ? (n === 1 ? 'drop' : 503) : undefined);
dir = join(work, 'b');
r = await run(dir, 'start', '0', file('Dahlia.wav', 36));
is('trouble: done', [states(r), await stored('Dahlia.wav')], [['done'], 'ok 1234']);
is('trouble: only that part again', [count(/parts\/1/), count(/parts\/2/), count(/parts\/3/)], [1, 3, 1]);

// The last answer gets lost.
n = 0;
trouble = (m, u) => (/complete/.test(u) && n++ < 1 ? 'lose' : undefined);
r = await run(join(work, 'c'), 'start', '0', file('Elm.wav', 1));
is('lost answer: done', [states(r), await stored('Elm.wav'), n], [['done'], 'ok 1234', 2]);

// Closed halfway, opened again.
seen = [];
trouble = () => undefined;
dir = join(work, 'd');
r = await run(dir, 'start', '0', file('Fern.wav', 60), '--quit-after', '1');
is('closed: stopped partway', r.code, 9);
const before = count(/parts/);
r = await run(dir, 'resume');
is('opened again: done', [states(r), await stored('Fern.wav'), before < 8], [['done'], 'ok 1234', true]);

// Closed after the last part, before the last request got through.
trouble = (m, u) => (/complete/.test(u) ? 'drop' : undefined);
dir = join(work, 'e');
r = await run(dir, 'start', '0', file('Grove.wav', 1));
is('no last request: failed after many tries', states(r), ['failed']);
trouble = () => undefined;
r = await run(dir, 'retry');
is('tried again: done', [states(r), await stored('Grove.wav')], [['done'], 'ok 1234']);

// The server says no.
seen = [];
trouble = (m, u) => (/parts/.test(u) ? 413 : undefined);
dir = join(work, 'f');
r = await run(dir, 'start', '0', file('Hazel.wav', 1));
is('refused: failed with its reason, once', [states(r), r.jobs[0].error, count(/parts/)], [['failed'], 'Trouble.', 1]);
trouble = () => undefined;
r = await run(dir, 'retry');
is('refused, then retried: done', [states(r), await stored('Hazel.wav')], [['done'], 'ok 1234']);

console.log(`background uploads: ${pass} passed, ${fail} failed`);
proxy.close();
await call('POST', '/api/me/logout', undefined, token);
rmSync(work, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
