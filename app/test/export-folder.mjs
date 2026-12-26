// Checks what the desktop export folder uploads (src/lib/desktop.web.ts), with a pretend disk and server.
// Run: node app/test/export-folder.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-folder-')), 'out.mjs');
const T = (globalThis.__t = { disk: new Map(), uploads: [], toasts: [], checks: 0, offline: false, known: [], onEvent: null });
const kept = new Map([['pocket.watch.folder.u', '/fl'], ['pocket.watch.since.u', String(Date.now() - 1000)]]);
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
globalThis.window = { __TAURI_INTERNALS__: {}, addEventListener() {} };
// The waits for a render to settle, sped up.
const slow = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => slow(f, ms / 50, ...a);

const stubs = {
  '@/stores/ui': 'export const ui = { toast: (m) => void __t.toasts.push(m), actions() {} };',
  '@/stores/uploads': 'export const isAudioFile = (n) => n.endsWith(".wav"); export const useUploads = { getState: () => ({ enqueue: (s) => void __t.uploads.push(...s.map((x) => x.name)) }) };',
  './api': `export const api = { checkUploads: async ({ files }) => { __t.checks++; if (__t.offline) throw new Error('offline');
    return { existing: files.flatMap((f, i) => (__t.known.some((k) => k.name === f.filename && k.size === f.sizeBytes && k.at >= f.modifiedAt - 2000) ? [i] : [])) }; } };`,
  './source.web': 'export const analyzeFile = async () => null;',
  '@tauri-apps/plugin-fs': `const d = () => __t.disk;
    export const stat = async (p) => { const f = d().get(p); if (!f) throw new Error('gone'); return { size: f.size, mtime: new Date(f.at) }; };
    export const readDir = async () => [...d().keys()].map((p) => ({ isFile: true, name: p.split('/').pop() }));
    export const watch = async (_, f) => { __t.onEvent = f; return () => {}; };`,
  '@tauri-apps/api/path': "export const join = async (...p) => p.join('/');",
};
await build({
  entryPoints: [join(root, 'app/src/lib/desktop.web.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  nodePaths: [join(root, 'app/node_modules')],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^(@|\.)/ }, (a) => (a.path in stubs ? { path: a.path, namespace: 's' } : a.kind === 'dynamic-import' ? { path: a.path, external: true } : undefined));
    b.onLoad({ filter: /.*/, namespace: 's' }, (a) => ({ contents: stubs[a.path] }));
  } }],
});
const folder = await import(pathToFileURL(out));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const land = async (name, size, at) => {
  T.uploads = []; T.toasts = [];
  T.disk.set(`/fl/${name}`, { size, at });
  T.onEvent({ type: { create: { kind: 'file' } }, paths: [`/fl/${name}`] });
  await new Promise((r) => slow(r, 400));
};
const DAY = 86_400_000, now = Date.now();
T.known = [{ name: 'song_13.wav', size: 100, at: now - 2 * DAY }, { name: 'song_14.wav', size: 100, at: now - DAY }];
await folder.startWatcher('u');

await land('song_13.wav', 100, now - 5 * DAY);
is('a song already in Pocket, moved in: nothing uploaded', T.uploads, []);
is('and it says so', T.toasts, ['song_13.wav is already in Pocket']);
await land('song_13.wav', 100, now - 5 * DAY);
is('touched again: no second look', [T.uploads, T.toasts], [[], []]);
await land('song_15.wav', 100, now);
is('a new export uploads', T.uploads, ['song_15.wav']);
await land('song_14.wav', 100, now + 5000);
is('an old name rendered again uploads', T.uploads, ['song_14.wav']);
T.offline = true;
await land('song_16.wav', 100, now);
is('no answer from the server: uploads anyway', T.uploads, ['song_16.wav']);

console.log(`export folder: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
