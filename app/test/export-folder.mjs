// Checks the desktop export folder (src/lib/exportWatcher.web.ts and exportFiles.ts), with a pretend disk
// and server. Run: node app/test/export-folder.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-folder-'));
const DAY = 86_400_000, now = Date.now();
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
globalThis.window = { __TAURI_INTERNALS__: {}, addEventListener() {} };
// Waiting for a render to settle, sped up: the clock and the timers run 40 times as fast.
const slow = globalThis.setTimeout, clock = Date.now, FAST = 40;
Date.now = () => now + (clock() - now) * FAST;
globalThis.setTimeout = (f, ms, ...a) => slow(f, ms / FAST, ...a);

const T = (globalThis.__t = {});
/** The pretend server: files songs the way the real one does, by `trackId`, `forceNewTrack` or name. */
T.upload = async (s) => {
  try {
    await s.prepare();
  } catch (e) {
    s.onDropped('failed');
    return T.uploads.push(`${s.name}: ${e.name}`);
  }
  if (T.fail) return s.onDropped('failed');
  const at = await s.place();
  const lib = T.lib;
  const title = s.name.replace(/\.\w+$/, '');
  let t = at.trackId ? lib.tracks.find((x) => x.id === at.trackId) : at.newSong ? null : lib.tracks.find((x) => x.title === title);
  const file = { filename: s.name, sizeBytes: s.size, at: s.exportedAt };
  if (t) t = { ...t, currentVersion: file, versions: [...t.versions, file] };
  else t = { id: `t${++T.n}`, title: at.newSong ?? title, updatedAt: T.n, currentVersion: file, versions: [file] };
  T.lib.tracks = [...lib.tracks.filter((x) => x.id !== t.id), t];
  T.uploads.push(`${s.name} > ${t.id} v${t.versions.length}`);
  s.onUploaded(t);
};
const stubs = {
  '@/stores/ui': 'export const ui = { toast: (m) => void __t.toasts.push(m), actions: (a) => void __t.menus.push(a.title) };',
  '@/stores/library': `export const useLibrary = { getState: () => __t.lib }; export const findTrack = (s, id) => s.tracks.find((t) => t.id === id);`,
  '@/stores/uploads': 'let q = Promise.resolve(); export const isAudioFile = (n) => n.endsWith(".wav"); export const useUploads = { getState: () => ({ enqueue: (s) => { for (const x of s) q = q.then(() => __t.upload(x)); } }) };',
  './api': `export const api = {
    checkUploads: async ({ files }) => { __t.checks++; if (__t.offline) throw new Error('offline');
      const hits = files.flatMap((f, i) => { const t = __t.lib.tracks.find((t) => t.versions.some((v) => v.filename === f.filename && v.sizeBytes === f.sizeBytes && v.at >= f.modifiedAt - 2000)); return t ? [{ i, t: t.id }] : []; });
      return { existing: hits.map((h) => h.i), ...(__t.old ? {} : { tracks: hits.map((h) => h.t) }) }; },
    createCollection: async (name, trackIds) => ({ id: 'c' + ++__t.n, name, trackIds }),
    updateCollection: async (id, p) => ({ ...__t.lib.collections.find((c) => c.id === id), ...p }) };`,
  './localLibrary': 'export const isLocalId = (id) => id.startsWith("local");',
  './source.web': 'export const analyzeFile = async () => null;',
  '@tauri-apps/plugin-dialog': 'export const open = async () => __t.pick;',
  '@tauri-apps/plugin-fs': `const at = (p) => { const f = __t.disk.get(p); if (!f) throw new Error('gone'); return f; };
    export const stat = async (p) => ({ size: at(p).size, mtime: new Date(at(p).at) });
    export const readFile = async (p) => new Uint8Array(at(p).size);
    export const watch = async (_, f) => { __t.event = f; return () => {}; };`,
  '@tauri-apps/api/core': `const up = (p) => p.slice(0, p.lastIndexOf('/'));
    export const invoke = async (c, a) => {
      const d = __t.disk;
      if (c === 'scan_folder') {
        if (__t.unplugged) throw 'gone';
        const files = [...d].filter(([p]) => p.startsWith(a.root + '/')).map(([path, f]) => ({ path, size: f.size, mtime: f.at }));
        return { files, folders: [...new Set(files.map((f) => up(f.path)))].filter((p) => p !== a.root).map((path) => ({ path, size: 0, mtime: 0 })), capped: false };
      }
      if (c === 'same_files') return (d.get(a.a).body ?? a.a) === (d.get(a.b).body ?? a.b);
      if (c === 'move_path') { for (const [p, f] of [...d]) if (p === a.from || p.startsWith(a.from + '/')) { d.delete(p); d.set(a.to + p.slice(a.from.length), f); } return; }
      if (c === 'move_to_trash') { for (const p of [...d.keys()]) if (a.paths.some((x) => p === x || p.startsWith(x + '/'))) d.delete(p); return; }
      throw 'no ' + c;
    };`,
};
const bundle = async (entry, name) => {
  const outfile = join(dir, name);
  await build({
    entryPoints: [join(root, entry)],
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error',
    nodePaths: [join(root, 'app/node_modules')],
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^@shared\// }, (a) => ({ path: join(root, 'shared', `${a.path.slice(8)}.ts`) }));
      b.onResolve({ filter: /^\.\/desktop$/ }, () => ({ path: join(root, 'app/src/lib/desktop.web.ts') }));
      b.onResolve({ filter: /^(@|\.)/ }, (a) => (a.path in stubs ? { path: a.path, namespace: 's' } : a.kind === 'dynamic-import' ? { path: a.path, external: true } : undefined));
      b.onLoad({ filter: /.*/, namespace: 's' }, (a) => ({ contents: stubs[a.path] }));
    } }],
  });
  return import(pathToFileURL(outfile));
};
const [w, rules] = await Promise.all([bundle('app/src/lib/exportWatcher.web.ts', 'watcher.mjs'), bundle('app/src/lib/exportFiles.ts', 'rules.mjs')]);

let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const wait = (ms = 420) => new Promise((r) => slow(r, ms));
const song = (id, title, ...versions) => ({ id, title, updatedAt: 1, versions: versions.map(([filename, sizeBytes, at]) => ({ filename, sizeBytes, at })), get currentVersion() { return this.versions.at(-1); } });
const clean = () => { T.uploads = []; T.toasts = []; T.menus = []; };
const setUp = async ({ disk = {}, tracks = [], keep = false, settings = {} } = {}) => {
  w.stopWatcher();
  if (!keep) {
    kept.clear();
    kept.set('pocket.watch.folder.u', '/fl');
    kept.set('pocket.watch.since.u', String(now - 1000));
    for (const [k, v] of Object.entries(settings)) kept.set(k, v);
    Object.assign(T, { disk: new Map(Object.entries(disk)), n: 0, checks: 0, offline: false, old: false, fail: false, unplugged: false, pick: null, event: null });
    T.lib = { tracks, stems: [], collections: [], loaded: true, lastSync: 1, upsertCollection: (c) => { T.lib.collections = [...T.lib.collections.filter((x) => x.id !== c.id), c]; } };
  }
  clean();
  await w.startWatcher('u');
  await wait(60);
};
let size = 100;
/** An export, as FL Studio writes it. */
const land = async (name, f = {}, ms) => { clean(); T.disk.set(`/fl/${name}`, { size: ++size, at: Date.now(), ...f }); T.event(); await wait(ms); };
const mv = async (from, to, ms) => { clean(); T.disk.set(`/fl/${to}`, T.disk.get(`/fl/${from}`)); T.disk.delete(`/fl/${from}`); T.event(); await wait(ms); };
const questions = () => w.useWatcher.getState().questions;
const known = (name) => w.useWatcher.getState().known.get(`/fl/${name}`);

// ---- one folder, as it always worked
await setUp({ tracks: [song('a', 'alba', ['alba.wav', 100, now - 2 * DAY]), song('b', 'bora', ['bora.wav', 100, now - DAY])] });
await land('alba.wav', { size: 100, at: now - 5 * DAY });
is('a song already in Pocket, moved in: nothing uploaded', T.uploads, []);
is('and it says so', T.toasts, ['alba.wav is already in Pocket']);
is('and its song is known', known('alba.wav').track, 'a');
T.checks = 0; clean(); T.event(); await wait();
is('touched again: no second look', [T.uploads, T.toasts, T.checks], [[], [], 0]);
await land('coda.wav');
is('a new export uploads', T.uploads, ['coda.wav > t1 v1']);
await land('bora.wav');
is('an old name rendered again is a version', T.uploads, ['bora.wav > b v2']);
T.offline = true;
await land('dusk.wav');
is('no answer from the server: uploads anyway', T.uploads, ['dusk.wav > t2 v1']);
T.offline = false; T.fail = true;
await land('echo.wav');
clean(); T.fail = false; T.event(); await wait();
is('one that failed isn’t tried over and over', T.uploads, []);
is('no questions so far', questions(), []);

// ---- the same name in another folder
await land('For Jared/bora.wav');
is('same name, other folder: a song of its own', T.uploads, ['bora.wav > t3 v1']);
is('and a question', questions(), [{ kind: 'version', path: '/fl/For Jared/bora.wav', track: 't3', like: ['b'] }]);
w.answered(questions()[0]);
await land('For Jared/bora.wav');
is('exported there again: its next version, no question', [T.uploads, questions()], [['bora.wav > t3 v2'], []]);
await land('bora.wav');
is('exported in the first folder: that song', T.uploads, ['bora.wav > b v3']);
await land('Beats/new one.wav');
is('a new name in a folder', [T.uploads, questions()], [['new one.wav > t4 v1'], []]);

// ---- same name and size, other sound
await land('Beats/coda.wav', { size: T.disk.get('/fl/coda.wav').size, at: T.disk.get('/fl/coda.wav').at - 500, body: 'other' });
is('same name, size and age but another sound: its own song', [T.uploads, questions().length], [['coda.wav > t5 v1'], 1]);
w.answered(questions()[0]);

// ---- moving
await mv('bora.wav', 'For Zack/bora.wav');
is('moved in Finder: nothing uploads', [T.uploads, T.toasts, questions()], [[], [], []]);
is('its song goes with it', [known('For Zack/bora.wav').track, known('bora.wav')], ['b', undefined]);
await mv('For Zack/bora.wav', 'For Zack/renamed.wav');
await land('For Zack/renamed.wav');
is('renamed, then exported under that name: same song', T.uploads, ['renamed.wav > b v4']);
await land('bora.wav');
is('the old name again where it was: asks', [T.uploads, questions()[0].like.includes('b')], [['bora.wav > t6 v1'], true]);
T.lib.tracks = T.lib.tracks.filter((t) => t.id !== 't6');
w.trackMerged('t6', 'b');
is('answered: a version', [questions(), known('bora.wav').track], [[], 'b']);
await mv('bora.wav', 'For Zack/bora.wav');
await land('bora.wav');
is('that answer is remembered, even after moving it away again', [T.uploads, questions()], [['bora.wav > b v5'], []]);
await wait(60);
is('moved in Pocket', await w.moveFiles([['/fl/For Zack', '/fl/Zack']]), { done: [['/fl/For Zack', '/fl/Zack']], error: null });
clean(); await wait();
is('a whole folder: everything keeps its song', [T.uploads, known('Zack/renamed.wav').track, questions()], [[], 'b', []]);

// ---- copies
T.disk.set('/fl/Copies/coda.wav', { ...T.disk.get('/fl/coda.wav') }); clean(); T.event(); await wait();
is('a copy: nothing uploads, same song', [T.uploads, known('Copies/coda.wav')], [[], { sig: known('coda.wav').sig, track: 't1', copy: true }]);
await land('Copies/coda.wav');
is('exported over the copy: asks', [T.uploads, questions().length], [['coda.wav > t7 v1'], 1]);
w.answered(questions()[0]);

// ---- deleted
clean(); T.disk.delete('/fl/Beats/new one.wav'); T.event(); await wait();
is('deleted in Finder: asks about its song', questions(), [{ kind: 'deleted', files: [{ path: '/fl/Beats/new one.wav', track: 't4' }] }]);
await land('Beats/new one.wav');
is('exported again: still its song, and nothing to ask', [T.uploads, questions()], [['new one.wav > t4 v2'], []]);
T.disk.delete('/fl/Zack/renamed.wav'); T.event(); await wait();
is('another file of that song is left: no question', questions(), []);
const all = T.disk; T.unplugged = true; T.event(); await wait();
is('the drive unplugged: no question, and it says so', [questions(), !!w.useWatcher.getState().error], [[], true]);
T.unplugged = false;
await w.trashFiles(['/fl/Copies']); await wait();
is('deleted in Pocket (it asked already): no question', questions(), []);

// ---- a restart remembers
await setUp({ keep: true });
is('after a restart only the one that failed goes up again', T.uploads.map((x) => x.split(' ')[0]), ['echo.wav']);
clean(); T.lib.tracks = T.lib.tracks.filter((t) => t.id !== 't1'); T.event(); await wait();
is('deleted from Pocket: the file doesn’t bring it back', T.uploads, []);
await land('coda.wav');
is('until it’s exported again', T.uploads.length, 1);
w.stopWatcher();
await land('later.wav', { at: now - 9 * DAY });
await setUp({ keep: true });
is('what came while Pocket was closed uploads', T.uploads, [`later.wav > ${known('later.wav')?.track} v1`]);
is('all of it is on the pretend disk still', T.disk === all, true);

// ---- updating from before folders inside were looked at
const seen = { '/fl/old.wav': `100:${now - 3 * DAY}`, '/elsewhere/x.wav': '1:1' };
await setUp({
  settings: { 'pocket.watch.seen.u': JSON.stringify(seen) },
  tracks: [song('a', 'old', ['old.wav', 100, now - 3 * DAY]), song('b', 'in', ['in.wav', 70, now])],
  disk: { '/fl/old.wav': { size: 100, at: now - 3 * DAY }, '/fl/never.wav': { size: 90, at: now - 4 * DAY }, '/fl/A/one.wav': { size: 80, at: now + 5 }, '/fl/A/in.wav': { size: 70, at: now - DAY }, '/fl/B/two.wav': { size: 81, at: now - DAY } },
});
await wait(150);
is('nothing suddenly uploads', T.uploads, []);
is('what’s in the folders is asked about, except what’s in Pocket', questions(), [{ kind: 'subfolders', songs: 2, folders: 2 }]);
is('songs are found', [known('old.wav').track, known('A/in.wav').track, known('never.wav').skip], ['a', 'b', true]);
await w.uploadFiles(['/fl/A/one.wav', '/fl/B/two.wav']); await wait(100);
is('uploading them', T.uploads.sort(), ['one.wav > t2 v1', 'two.wav > t1 v1']);
await land('A/three.wav');
is('new exports in folders upload by themselves', T.uploads, ['three.wav > t3 v1']);

// ---- numbered exports
await setUp();
await land('chowa_7.wav');
await land('chowa_8.wav', { size });
is('chowa_7 and chowa_8 are versions, also when they’re the same size', T.uploads, ['chowa_8.wav > t1 v2']);
T.disk.delete('/fl/chowa_7.wav'); T.event(); await wait();
is('an older export deleted: no question', questions(), []);

// ---- a server from before it said which song
await setUp({ tracks: [song('a', 'old', ['old.wav', 100, now])], disk: { '/fl/old.wav': { size: 100, at: now - DAY } } });
T.old = true;
kept.delete('pocket.files.index.u'); kept.delete('pocket.files.memory.u');
await setUp({ keep: true }); await wait(100);
is('the library tells instead', known('old.wav').track, 'a');

// ---- a folder that becomes a collection
await setUp({ tracks: [song('a', 'one', ['one.wav', 100, now])], disk: { '/fl/P/one.wav': { size: 100, at: now - DAY }, '/fl/P/two.wav': { size: 101, at: now - DAY }, '/fl/P/In/three.wav': { size: 102, at: now - DAY } } });
await wait(100);
const c = await w.folderToCollection('/fl/P', 'P', false, true); await wait(150);
const inIt = (id = c.id) => T.lib.collections.find((x) => x.id === id).trackIds;
is('only the files directly in it; the missing one is uploaded and joins', [T.uploads, inIt()], [['two.wav > t2 v1'], ['a', 't2']]);
await land('P/four.wav');
is('keeps adding new songs', inIt(), ['a', 't2', known('P/four.wav').track]);
T.lib.collections[0].trackIds = ['a'];
await land('P/two.wav');
is('one taken out by hand stays out', inIt(), ['a']);
await w.moveFiles([['/fl/P', '/fl/Q']]); await wait(60);
await land('Q/five.wav');
is('still after the folder is renamed', inIt().length, 2);
const deep = await w.folderToCollection('/fl/Q', 'Deep', true, false); await wait(150);
is('with the folders inside it', inIt(deep.id).length, 5);
await land('Q/six.wav');
is('off: new ones stay out', inIt(deep.id).length, 5);

// ---- the folder itself moved, and picked again
for (const [p, f] of [...T.disk]) { T.disk.delete(p); T.disk.set(p.replace('/fl/', '/new/'), f); }
T.pick = '/new'; clean();
await w.chooseWatchFolder(); await wait(150);
is('its files are still known', [T.uploads, T.menus, w.useWatcher.getState().known.get('/new/Q/one.wav')?.track], [[], [], 'a']);

// ---- another account
await w.startWatcher('someone else'); await wait(60);
is('someone else’s folder isn’t theirs', [w.useWatcher.getState().folder, w.useWatcher.getState().known.size], [null, 0]);

// ---- small rules
is('names', ['a/b', 'con.wav', 'ok.wav', '.x', 'x ', ''].map((n) => !rules.nameProblem(n)), [false, false, true, false, false, false]);
is('a free name', rules.freeName('beat.wav', (n) => ['beat.wav', 'beat 2.wav'].includes(n)), 'beat 3.wav');
is('windows paths', [rules.nameOf('C:\\FL\\a.wav'), rules.dirOf('C:\\FL\\a.wav'), rules.joinPath('C:\\FL', 'b'), rules.isInside('C:\\FL2\\a', 'C:\\FL'), rules.pathAfter('C:\\FL\\A\\x', 'C:\\FL\\A', 'C:\\FL\\B')], ['a.wav', 'C:\\FL', 'C:\\FL\\b', false, 'C:\\FL\\B\\x']);

console.log(`export folder: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
