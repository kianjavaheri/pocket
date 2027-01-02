// Checks that Pocket opens where you left off (src/stores/resume.ts with the real player), with a pretend engine, server and storage.
// Run: node app/test/resume.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-resume-')), 'out.mjs');
const T = (globalThis.__t = { store: new Map(), engine: [], at: 0, playing: false, versions: {}, app: null });
const stubs = {
  'react-native': "export const Platform = { OS: 'web' }; export const AppState = { addEventListener: (_, f) => { __t.app = f; } };",
  '@/lib/storage': 'export const kv = { get: async (k) => (__t.store.has(k) ? JSON.parse(__t.store.get(k)) : null), set: async (k, v) => void __t.store.set(k, JSON.stringify(v)), remove: async (k) => void __t.store.delete(k) };',
  '@/lib/api': 'export const api = { versions: async (id) => __t.versions[id] ?? [] };',
  '@/lib/engine': `export const engine = { load: async (s, at) => { __t.engine.push([s.id, at, s.url]); __t.at = at; return 143; }, play() { __t.playing = true; }, pause() { __t.playing = false; }, seek(s) { __t.at = s; },
    status: async () => ({ position: __t.at, playing: __t.playing }), localFile: () => null, prepare: async (s) => void __t.engine.push(['prepare', s.id]), unlock() {}, stop() {}, setLoop() {}, setVolume() {}, setSpeed() {}, setNowPlaying() {}, onEnded() {}, onState() {}, onRemote() {} };`,
  '@/lib/backfill': 'export const backfillAnalysis = async () => null;',
  '@/lib/fileBars': 'export const fillBars = async () => null;',
  '@/lib/history': 'export const markPlayed = () => {};',
  '@/lib/measure': 'export const patchFrom = () => null;',
  './downloads': 'export const setInUse = () => {}; export const useDownloads = { getState: () => ({ olderCopy: () => null, localUri: () => null }) };',
  './ui': 'export const ui = { toast() {} };',
  './library': `import { create } from 'zustand'; export const useLibrary = create(() => ({ userId: null, tracks: [], stems: [], ensureFresh: async () => {} }));
    export const findTrack = (s, id) => s.tracks.find((t) => t.id === id); export const trackById = (id) => findTrack(useLibrary.getState(), id);`,
};
await build({
  stdin: { contents: "export * from '@/stores/resume'; export { usePlayer } from '@/stores/player'; export { useLibrary } from './library';", resolveDir: join(root, 'app/src/stores') },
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
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const version = (id, more = {}) => ({ id, versionNumber: 1, filename: `${id}.mp3`, durationMs: 143_000, peaks: [], analyzed: true, bars: null, url: `https://x/${id}?exp=${Date.now() + 1e7}`, ...more });
const song = (id, more) => ({ id, title: id, currentVersion: version(`${id}-now`, more) });
const songs = [song('song_12'), song('song_13'), song('song_14')];
/** Opens the app fresh; `tracks` is what's in the library by then. */
const open = async (tracks = songs, user = 'u') => {
  T.engine = []; T.playing = false;
  const app = await import(`${pathToFileURL(out)}?${n++}`);
  app.useLibrary.setState({ userId: user, tracks });
  await wait();
  return { ...app, now: () => { const s = app.usePlayer.getState(); return [s.queue[s.index]?.trackId, s.position, s.duration, s.playing]; } };
};

let a = await open();
is('first time: nothing on', a.now(), [undefined, 0, 0, false]);
await a.usePlayer.getState().playTracks(songs.map((s) => s.id), 1);
T.at = 32.4;
await wait(450);
let b = await open();
is('a single song or list without a page: from nowhere', b.usePlayer.getState().from, null);
is('closed while playing: same song, same second, paused', b.now(), ['song_13', 32.4, 143, false]);
is('nothing is loaded until play', T.engine, []);
is('the queue is still there', [b.usePlayer.getState().queue.length, b.usePlayer.getState().upNext], [3, 2]);
b.usePlayer.getState().toggle();
await wait();
is('play carries on from there', T.engine[0].slice(0, 2), ['song_13-now', 32.4]);
b.usePlayer.getState().toggle();
b.usePlayer.getState().seek(70);
b.usePlayer.getState().setLoop({ trackId: 'song_13', start: 60, end: 80 });
await wait();
a = await open();
is('a seek while paused, and the loop', [a.now(), a.usePlayer.getState().loop], [['song_13', 70, 143, false], { trackId: 'song_13', start: 60, end: 80 }]);
a.usePlayer.getState().seek(75);
await wait();
is('moved before pressing play', (await open()).now()[1], 75);

is('another account sees nothing', (await open(songs, 'other')).now()[0], undefined);
is('a shorter mix came in: from the top', (await open([songs[0], song('song_13', { durationMs: 50_000 }), songs[2]])).now(), ['song_13', 0, 50, false]);
is('an earlier song in the queue was deleted', (await open(songs.slice(1))).now()[0], 'song_13');
is('the song itself was deleted', (await open([songs[0]])).now()[0], undefined);

// An older mix picked by hand, a day later.
a = await open();
const old = version('song_13-old', { url: 'https://x/old?exp=1' });
T.versions.song_13 = [version('song_13-old', { url: `https://x/renewed?exp=${Date.now() + 1e7}` })];
await a.usePlayer.getState().playVersion('song_13', old, 10);
is('its link is renewed before playing', T.engine[0], ['song_13-old', 10, T.versions.song_13[0].url]);
a.usePlayer.getState().toggle();
await wait();
b = await open();
is('it comes back as that mix', b.usePlayer.getState().queue[b.usePlayer.getState().index].version.id, 'song_13-old');
b.usePlayer.getState().stop();
await wait();
is('stopped (signed out, song deleted): forgotten', (await open()).now()[0], undefined);

let f = await open();
await f.usePlayer.getState().playTracks(songs.map((s) => s.id), 0, '/tag/jared');
is('started from a tag', f.usePlayer.getState().from, '/tag/jared');
f.usePlayer.getState().next();
await wait();
is('the next song is still from there', f.usePlayer.getState().from, '/tag/jared');
await f.usePlayer.getState().playVersion(songs[1].id, version('other-mix'));
is('another version of the song that is on: same place', f.usePlayer.getState().from, '/tag/jared');
f = await open();
is('still from the tag after reopening', f.usePlayer.getState().from, '/tag/jared');
await f.usePlayer.getState().playTracks([songs[2].id]);
is('the same song started elsewhere: not from the tag', f.usePlayer.getState().from, null);
console.log(`resume: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
