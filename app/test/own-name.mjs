// Checks that songs kept on this device follow a changed name (src/stores/ownName.ts).
// Run: node app/test/own-name.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-name-')), 'out.mjs');
const store = (name) => `
const subs = new Set(); let state = {};
export const ${name} = { getState: () => state, subscribe: (f) => (subs.add(f), () => subs.delete(f)),
  setState: (p) => { const was = state; state = { ...state, ...(typeof p === 'function' ? p(state) : p) }; for (const f of [...subs]) f(state, was); } };
globalThis.${name} = ${name};`;
const stubs = {
  auth: store('useAuth'),
  library: store('useLibrary'),
  api: `export const api = { updateTrack: async (id, p) => { globalThis.saved.push([id, p]); return { ...globalThis.useLibrary.getState().tracks.find((t) => t.id === id), ...p }; } };`,
  localLibrary: `export const isLocalId = (id) => id.startsWith('local-');`,
};
await build({
  entryPoints: [join(root, 'app/src/stores/ownName.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: { '@shared': join(root, 'shared') },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /(\/api|\/localLibrary|^\.\/auth|^\.\/library)$/ }, (a) => ({ path: a.path.split('/').pop(), namespace: 's' }));
    b.onLoad({ filter: /.*/, namespace: 's' }, (a) => ({ contents: stubs[a.path] }));
  } }],
});
globalThis.saved = [];
await import(pathToFileURL(out));
const { useAuth, useLibrary, saved } = globalThis;
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const tick = () => new Promise((r) => setTimeout(r, 5));
let refreshed = 0;
const upsertTrack = (t) => useLibrary.setState((s) => ({ tracks: s.tracks.map((x) => (x.id === t.id ? t : x)) }));
const user = (id, displayName) => useAuth.setState({ user: id ? { id, displayName } : null });

user('u', 'kian99');
await tick();
is('signing in changes nothing', saved, []);
user('u', 'Kian J');
await tick();
is('waits for the songs', saved, []);
useLibrary.setState({ userId: 'u', upsertTrack, refresh: async () => void refreshed++, stems: [], tracks: [
  { id: 'local-1', producer: 'kian99' }, { id: 'local-2', producer: 'Jared' }, { id: 'local-3', producer: null }, { id: 'c1', producer: 'Jared, Kian99' }, { id: 'local-4', producer: null, vocalist: 'Mia, kian99' },
] });
await tick();
is('only the one on this device is saved here', saved, [['local-1', { producer: 'Kian J' }], ['local-4', { vocalist: 'Mia, Kian J' }]]);
is('all of them show it', useLibrary.getState().tracks.map((t) => t.producer), ['Kian J', 'Jared', null, 'Jared, Kian J', null]);
is('on the vocals too', useLibrary.getState().tracks[4].vocalist, 'Mia, Kian J');
is('then asks the server', refreshed, 1);
user('u', 'Kian J');
user(null);
user('other', 'Someone');
await tick();
is('another account is not a new name', [saved.length, refreshed], [2, 1]);

console.log(`own name: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
