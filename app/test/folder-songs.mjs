// Checks saving songs from other devices into a watched folder (src/lib/folderSongs.web.ts), with a pretend
// folder and server. Run: node app/test/folder-songs.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
globalThis.window = { __TAURI_INTERNALS__: {}, addEventListener() {} };
// The clock and the timers run 50 times as fast.
const slow = globalThis.setTimeout, clock = Date.now, began = clock(), FAST = 50;
Date.now = () => began + (clock() - began) * FAST;
globalThis.setTimeout = (f, ms, ...a) => slow(f, ms / FAST, ...a);
const T = (globalThis.__t = { toasts: [], fetched: [], put: [] });
globalThis.fetch = async (url) => { T.fetched.push(url); if (T.offline) throw new Error('offline'); return { ok: true, arrayBuffer: async () => new ArrayBuffer(T.short ? 3 : 10) }; };

const store = (name, state) => `import { create } from 'zustand'; export const ${name} = (__t.${name} = create(() => (${state})));`;
const stubs = {
  '@/stores/ui': 'export const ui = { toast: (m) => void __t.toasts.push(m) };',
  '@/stores/library': `${store('useLibrary', '{ tracks: [], lastSync: 1, ensureFresh: async () => {} }')} export const trackById = (id) => useLibrary.getState().tracks.find((t) => t.id === id);`,
  '@/stores/uploads': store('useUploads', '{ items: [] }'),
  './localLibrary': 'export const isLocalId = (id) => id.startsWith("local");',
  './exportWatcher': `${store('useWatcher', '{ roots: [], files: [], known: new Map() }')} export const showInFinder = () => {}; export const fileThere = async () => true; export const pickFolder = async (_, at) => ((__t.at = at), __t.pick);
    export const putFile = async (dir, name, bytes, track, date) => { const path = dir + '/' + name; __t.put.push(path); useWatcher.setState((s) => ({ files: [...s.files, { path, size: bytes.length, mtime: date }], known: new Map(s.known).set(path, { sig: 'x', track }) })); return path; };`,
};
const outfile = join(mkdtempSync(join(tmpdir(), 'pocket-songs-')), 'songs.mjs');
await build({
  entryPoints: [join(root, 'app/src/lib/folderSongs.web.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', nodePaths: [join(root, 'app/node_modules')],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^@shared\// }, (a) => ({ path: join(root, 'shared', `${a.path.slice(8)}.ts`) }));
    b.onResolve({ filter: /^\.\/desktop$/ }, () => ({ path: join(root, 'app/src/lib/desktop.web.ts') }));
    b.onResolve({ filter: /^(@|\.)/ }, (a) => (a.path in stubs ? { path: a.path, namespace: 's' } : undefined));
    b.onLoad({ filter: /.*/, namespace: 's' }, (a) => ({ contents: stubs[a.path], resolveDir: join(root, 'app') }));
  } }],
});
const s = await import(pathToFileURL(outfile));

let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const wait = (ms = 130) => new Promise((r) => slow(r, ms));
const song = (id, x = {}) => ({ id, title: id, parentId: null, createdAt: 1, currentVersion: { filename: `${id}.wav`, sizeBytes: 10, url: `/${id}`, createdAt: 5 }, ...x });
const add = async (...t) => { T.put = []; T.fetched = []; T.toasts = []; T.useLibrary.setState((l) => ({ tracks: [...l.tracks, ...t] })); await wait(); };
const rootAt = (path, x = {}) => ({ path, since: 1, active: true, looked: true, error: null, capped: false, ...x });
const asking = () => s.useFolderSongs.getState().asking;

s.startFolderSongs('u');
T.useWatcher.setState({ roots: [rootAt('/fl')] });
await add(song('old'));
is('off: nothing is saved', T.put, []);
is('but it’s on the list', s.missingSongs(T.useLibrary.getState().tracks, T.useWatcher.getState()).map((t) => t.id), ['old']);
s.setAutoSave(true); await wait();
is('turned on: not everything from before', T.put, []);
await add(song('phone'));
is('a new song lands in the only folder', [T.put, T.toasts], [['/fl/phone.wav'], ['Saved “phone” to fl']]);
await add(song('stem', { parentId: 'old' }), song('local1'));
is('no stems, and none that are on this device', T.put, []);
T.useUploads.setState({ items: [{ id: '1', status: 'uploading' }] });
await add(song('dropped'));
is('nothing while something uploads', T.put, []);
T.useUploads.setState({ items: [{ id: '1', status: 'done', trackId: 'dropped' }] }); await wait();
is('dropped into Pocket here: it’s on this computer', T.put, []);
T.useWatcher.setState((w) => ({ files: [], known: new Map([...w.known].map(([p, k]) => [p, { ...k, gone: true }])) })); await add();
is('deleted from the folder: it stays away', T.put, []);
T.useWatcher.setState((w) => ({ known: new Map(w.known).set('/fl/export.wav', { sig: 'y', track: 'export' }) }));
await add(song('export'));
is('exported here', T.put, []);
T.offline = true;
await add(song('later'));
is('offline: no fuss', [T.put, T.toasts, T.fetched.length], [[], [], 1]);
await add();
is('and not over and over', T.fetched.length, 0);
T.offline = false; await wait(1300); await add();
is('tried again after a while', T.put, ['/fl/later.wav']);
T.short = true; T.toasts = [];
await s.saveToFolder(['old'], '/fl');
is('half a download isn’t saved', [T.put.includes('/fl/old.wav'), T.toasts], [false, ['Couldn’t save it. “old” didn’t download.']]);
T.short = false;

T.useWatcher.setState({ roots: [rootAt('/fl'), rootAt('/two')] });
await add(song('which'));
is('two folders: it asks', [T.put, asking()], [[], ['which']]);
s.leaveOut(['which']); await add();
is('no: not asked again', [T.put, asking()], [[], []]);
s.setAutoFolder('/two');
await add(song('there'));
is('or always the same one', T.put, ['/two/there.wav']);
T.useWatcher.setState({ roots: [rootAt('/fl'), rootAt('/two', { active: false, error: 'gone' })] });
await add(song('unplugged'));
is('which is unplugged', [T.put, asking()], [[], []]);
T.useWatcher.setState({ roots: [rootAt('/fl'), rootAt('/two')] }); await wait();
is('and back', T.put, ['/two/unplugged.wav']);

// by hand
const roots = () => T.useWatcher.getState().roots;
const to = () => s.targetOf(roots(), s.useFolderSongs.getState());
is('by hand: where new songs go', to(), '/two');
s.setAutoFolder(null);
is('or the first folder', to(), '/fl');
T.pick = null; await s.chooseSaveFolder();
is('closed again: nothing changes', [T.at, to()], ['/fl', '/fl']);
T.pick = '/fl/mine'; T.toasts = []; await s.chooseSaveFolder();
is('a folder inside a watched one', [to(), s.folderLabel(to(), roots()), T.toasts.length], ['/fl/mine', 'mine', 0]);
is('unplugged: the next one that’s there', s.targetOf([rootAt('/fl', { active: false }), rootAt('/two')], s.useFolderSongs.getState()), '/two');
T.pick = '/desk'; await s.chooseSaveFolder(); T.put = [];
is('one that isn’t watched says so', [to(), T.toasts.length], ['/desk', 1]);
const old = T.useLibrary.getState().tracks.find((t) => t.id === 'old');
await s.saveToFolder(['old'], to());
is('saved there, and it knows where', [T.put, s.fileOfSong(old)], [['/desk/old.wav'], '/desk/old.wav']);
s.setAutoFolder('/two'); await wait();

s.stopFolderSongs(); T.put = [];
s.startFolderSongs('u'); await wait();
is('after a restart nothing comes twice', [T.put, s.useFolderSongs.getState().auto], [[], true]);
is('and it still knows the folder', to(), '/desk');
s.startFolderSongs('other'); await add(song('theirs'));
is('another account has its own setting', [T.put, s.useFolderSongs.getState().auto], [[], false]);

console.log(`folder songs: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
