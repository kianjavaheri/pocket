// Playing on one device from another (src/stores/connect.ts with the real player), with several pretend devices and a pretend hub.
// Run: node app/test/connect.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-connect-')), 'out.mjs');
const all = (globalThis.__all = {});
const T = "globalThis.__all[new URL(import.meta.url).searchParams.get('i')]";
const stubs = {
  'react-native': "export const Platform = { OS: 'web' }; export const AppState = { addEventListener() {} };",
  '@/lib/storage': 'export const kv = { get: async () => null, set: async () => {}, remove: async () => {} };',
  '@/lib/api': `export const api = { versions: async () => [] }; export const CLIENT_ID = ${T}.client;`,
  '@/lib/live': `export const setLiveBusy = (b) => { ${T}.busy = b; }; export const setLiveHandlers = (h) => { ${T}.live = h; }; export const sendLive = (m) => ${T}.send(m);`,
  '@/lib/whoAmI': `export const whoAmI = async () => ({ id: ${T}.client, name: ${T}.client, kind: 'computer' });`,
  '@/lib/uploadTo': "export const thisDevice = 'this computer';",
  '@/lib/localLibrary': "export const isLocalId = (id) => !!id && id.startsWith('local-');",
  '@/lib/engine': `const t = ${T}; const at = () => t.at + (t.playing ? (Date.now() - t.since) / 1000 : 0);
    export const engine = { load: async (s, p) => { t.playing = false; await new Promise((r) => setTimeout(r, 30)); t.on = s.id; t.at = p; return 100; }, play() { if (!t.playing) { t.since = Date.now(); t.playing = true; } }, pause() { t.at = at(); t.playing = false; },
    seek(s) { t.at = s; t.since = Date.now(); }, status: async () => ({ position: at(), playing: t.playing }), silenced: () => t.playing && !!t.muted, localFile: () => null, prepare: async () => {}, unlock() {},
    stop() { t.playing = false; t.on = null; }, setLoop() {}, setVolume() {}, setSpeed() {}, setNowPlaying() {}, onEnded(f) { t.end = f; }, onState() {}, onRemote(f) { t.remote = f; } };`,
  '@/lib/backfill': 'export const backfillAnalysis = async () => null;',
  '@/lib/fileBars': 'export const fillBars = async () => null;',
  '@/lib/history': 'export const markPlayed = () => {};',
  '@/lib/measure': 'export const patchFrom = () => null;',
  './downloads': 'export const setInUse = () => {}; export const useDownloads = { getState: () => ({ olderCopy: () => null, localUri: () => null }) };',
  './comments': 'export const commentCame = () => {};',
  './ui': `export const ui = { toast(m) { ${T}.toasts.push(m); } };`,
  './library': `import { create } from 'zustand'; const t = ${T}; export const useLibrary = create((set) => ({ tracks: t.tracks, stems: [], ensureFresh: async () => {}, refresh: async () => { t.refreshed = true; if (t.later) set({ tracks: t.later }); } }));
    export const findTrack = (s, id) => s.tracks.find((x) => x.id === id); export const trackById = (id) => findTrack(useLibrary.getState(), id);`,
};
await build({
  stdin: { contents: "export * from '@/stores/connect'; export { usePlayer } from '@/stores/player';", resolveDir: join(root, 'app/src/stores') },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: { '@shared': join(root, 'shared') },
  nodePaths: [join(root, 'app/node_modules')],
  banner: { js: `import { createRequire as cr } from 'node:module'; const require = cr(${JSON.stringify(join(root, 'app/package.json'))});` },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => (a.path in stubs ? { path: a.path, namespace: 's' } : a.path.startsWith('@/') ? { path: join(root, 'app/src', `${a.path.slice(2)}.ts`) } : undefined));
    b.onLoad({ filter: /.*/, namespace: 's' }, (a) => ({ contents: stubs[a.path], resolveDir: join(root, 'app') }));
  } }],
});

let pass = 0, fail = 0, n = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const near = (what, got, want, by = 0.6) => (Math.abs(got - want) <= by ? pass++ : (fail++, console.log(`FAIL ${what}: ${got}, not ${want}`)));
const wait = (ms = 160) => new Promise((r) => setTimeout(r, ms));
const song = (id) => ({ id, title: id.toUpperCase(), currentVersion: { id: `${id}-v`, versionNumber: 1, filename: `${id}.wav`, durationMs: 100_000, peaks: [], analyzed: true, bars: null, url: `https://x/${id}` } });
const songs = ['a', 'b', 'c', 'local-d'].map(song);
const seats = new Map();
const post = (to, m) => setTimeout(() => { const d = all[to]; if (d?.up) d.live.message(JSON.parse(JSON.stringify(m))); }, 3);
const list = () => [...seats].map(([client, s]) => ({ client, ...s.device, now: s.now }));
const tellAll = () => { for (const c of seats.keys()) post(c, { type: 'devices', devices: list() }); };
const device = async (name, tracks = songs) => {
  const i = `${name}${++n}`;
  const t = (all[i] = { client: i, up: true, toasts: [], tracks, at: 0, playing: false, on: null });
  t.send = (m) => {
    if (!t.up) return false;
    const seat = seats.get(i);
    if (m.type === 'hello') seats.set(i, { device: m.device, now: m.now }), tellAll();
    else if (m.type === 'now') (seat.now = m.now), tellAll();
    else if (m.type === 'to') seats.has(m.client) ? post(m.client, { type: 'from', client: i, msg: m.msg }) : post(i, { type: 'gone', client: m.client });
    return true;
  };
  const m = await import(`${pathToFileURL(out)}?i=${i}`);
  await t.live.open();
  await wait(20);
  const p = () => m.usePlayer.getState();
  return { ...m, t, p, id: i,
    song: () => p().queue[p().index]?.trackId, on: () => m.useConnect.getState().on?.client ?? null,
    see: (d) => m.useConnect.getState().devices.find((x) => x.client === d.id),
    drop: () => { t.up = false; seats.delete(i); tellAll(); }, back: async () => { t.up = true; await t.live.open(); } };
};

const phone = await device('phone'), mac = await device('mac');
is('they see each other', [phone.see(mac)?.name, mac.see(phone)?.name], [mac.id, phone.id]);
await phone.p().playTracks(['a', 'b', 'c'], 1, '/');
phone.p().seek(20);
await wait();
is('the list says what plays', mac.see(phone)?.now, { title: 'B', playing: true });
is('a phone that plays stays reachable', phone.t.busy, true);

phone.playOn(phone.see(mac));
is('quiet here at once', [phone.t.playing, phone.p().elsewhere, phone.song(), phone.p().buffering], [false, true, 'b', true]);
await wait();
is('it plays there, with the queue', [mac.t.playing, mac.t.on, mac.p().queue.length, mac.p().index, mac.p().from], [true, 'b-v', 3, 1, '/']);
near('from the same second', mac.p().position, 20.2);
is('and shows here', [phone.p().playing, phone.p().buffering, phone.p().upNext, phone.see(mac).now.title], [true, false, 2, 'B']);
await wait(700);
near('counting along', phone.p().position, mac.t.at + (Date.now() - mac.t.since) / 1000, 0.45);

phone.p().toggle();
is('pause shows right away', phone.p().playing, false);
await wait();
is('and pauses there', [mac.t.playing, phone.p().playing], [false, false]);
const paused = phone.p().position;
await wait(400);
is('paused stands still', phone.p().position, paused);
phone.p().toggle();
phone.p().seek(50);
await wait();
near('seek', mac.t.at, 50, 0.1);
near('no jumping back', phone.p().position, 50.2);
const click = {};
click.target = click; // A button hands over its click event.
phone.p().next(click);
await wait();
is('next', [mac.t.on, phone.song(), phone.p().upNext], ['c-v', 'c', null]);
phone.p().cycleRepeat();
phone.p().toggleShuffle();
await wait();
is('repeat and shuffle', [mac.p().repeat, mac.p().shuffle, phone.p().repeat, phone.p().shuffle], ['all', true, 'all', true]);
phone.p().toggleShuffle();
phone.p().setLoop({ trackId: 'c', start: 10, end: 12 });
await wait(400);
is('a loop', mac.p().loop, { trackId: 'c', start: 10, end: 12 });
phone.p().setLoop(null);
await wait(300);
await phone.p().playTracks(['c', 'local-d', 'a'], 2, '/tag/x');
await wait();
is('another list from here, without what is only here', [mac.t.on, mac.p().queue.map((q) => q.trackId), phone.song(), phone.p().from, phone.t.on], ['a-v', ['c', 'a'], 'a', '/tag/x', null]);
await phone.p().playTracks(['local-d'], 0);
await wait();
is('a song only here says so', [phone.t.toasts.at(-1)?.startsWith('That song is only on'), mac.t.on], [true, 'a-v']);
phone.t.remote({ command: 'pause' });
await wait();
is('the media key too', mac.t.playing, false);
mac.p().toggle();
await wait();
is('buttons over there show here', phone.p().playing, true);
mac.t.end();
await wait();
is('the next song by itself', [phone.song(), mac.t.on], ['c', 'c-v']);

// ---- a third one
const pc = await device('pc');
phone.playOn(phone.see(pc));
await wait();
is('on to a third: the second is quiet', [mac.t.playing, pc.t.playing, pc.t.on, phone.on()], [false, true, 'c-v', pc.id]);
mac.playOn(mac.see(pc));
await wait();
is('two can watch', [mac.on(), mac.song(), mac.t.playing], [pc.id, 'c', false]);
pc.playOn(pc.see(mac));
await wait();
is('it moves to one of them, the other follows', [pc.on(), mac.on(), phone.on(), mac.t.playing, pc.t.playing], [mac.id, null, mac.id, true, false]);
phone.p().toggle();
await wait();
is('and controls the right one', [mac.t.playing, pc.p().playing], [false, false]);
phone.p().toggle();
await wait();
phone.playHere();
await wait();
is('back here', [phone.on(), phone.p().elsewhere, phone.t.playing, phone.t.on, mac.t.playing], [null, false, true, 'c-v', false]);

// ---- things that go wrong
phone.playOn(phone.see(mac));
await wait();
mac.drop();
await wait();
await mac.back();
await wait();
phone.p().toggle();
await wait();
is('a short break in the connection', [phone.on(), mac.t.playing], [mac.id, false]);
phone.playHere();
await wait();
is('paused moves back paused', [phone.p().playing, phone.t.playing, phone.song()], [false, false, 'c']);
phone.p().toggle();
await wait();
is('and plays from there', [phone.t.playing, phone.t.on], [true, 'c-v']);

const fresh = await device('fresh', [song('b')]);
fresh.t.later = songs;
phone.playOn(phone.see(fresh));
await wait();
is('a device that is behind catches up first', [fresh.t.refreshed, fresh.t.on], [true, 'c-v']);
phone.playHere();
await wait();
const tab = await device('tab');
tab.t.muted = true;
phone.playOn(phone.see(tab));
await wait(1200);
is('a browser nobody clicked in says so', [tab.t.playing, phone.p().playing, phone.t.toasts.at(-1)?.includes('Click anywhere')], [false, false, true]);
phone.playHere();
await wait();
phone.t.up = false;
phone.p().toggle();
await wait(50);
phone.playOn(phone.see(mac));
is('offline: it keeps playing here', [phone.on(), phone.t.playing, phone.t.toasts.at(-1)], [null, true, 'You’re offline.']);
phone.t.up = true;
phone.playOn(phone.see(mac));
await wait();
phone.t.live.stop();
is('signed out: nothing left', [phone.on(), phone.p().elsewhere, phone.useConnect.getState().devices.length], [null, false, 0]);

// The slow ones, together.
const x = await device('x'), y = await device('y'), z = await device('z');
await x.p().playTracks(['a', 'b'], 0);
x.playOn(x.see(y));
z.playOn({ ...z.see(y), client: 'nobody' });
await wait();
y.drop();
await wait(10_600);
is('gone for good: paused here, where it was', [x.on(), x.song(), x.p().playing, x.t.toasts.at(-1)?.includes('isn’t connected')], [null, 'a', false, true]);
is('no answer', [z.on(), z.t.toasts.at(-1)?.startsWith('Couldn’t reach')], [null, true]);

console.log(`connect: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
