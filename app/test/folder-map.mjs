// The computer's folders as another device shows them (src/lib/folderMap.ts).
// Run: node app/test/folder-map.mjs
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-map-')), 'out.mjs');
await build({ entryPoints: [join(root, 'app/src/lib/folderMap.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'error', alias: { '@shared': join(root, 'shared') } });
const { mapOf, lookIn, pathTo, placeIn } = await import(pathToFileURL(out));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));

const songs = { '/m/FL/a.wav': 'A', '/m/FL/x/b10.wav': 'B', '/m/FL/x/b2.wav': 'C', '/m/FL/x/y/d.wav': 'D', '/m/FL/x/y/d copy.wav': 'D', '/m/FL2/z.wav': 'Z' };
const files = [...Object.keys(songs), '/m/FL/secret.wav'].map((path) => ({ path }));
const map = mapOf([{ path: '/m/FL', name: 'FL' }, { path: '/m/FL2', name: 'FL2' }], files, (p) => songs[p] ?? null);
is('only songs in Pocket, each in its own folder', map.map((r) => r.songs.length), [5, 1]);
is('no files that aren’t', JSON.stringify(map).includes('secret'), false);
const all = () => true;
is('top', lookIn(map[0], '', all), { folders: [{ name: 'x', path: 'x', songs: 3 }], songs: ['A'] });
is('inside, by name with numbers in order', lookIn(map[0], 'x', all), { folders: [{ name: 'y', path: 'x/y', songs: 1 }], songs: ['C', 'B'] });
is('a song twice in a folder is listed once', lookIn(map[0], 'x/y', all).songs, ['D']);
is('deleted songs are left out, and folders with only those', lookIn(map[0], 'x', (id) => id !== 'D'), { folders: [], songs: ['C', 'B'] });
is('a folder whose name starts the same is another one', lookIn(mapOf([{ path: '/m', name: 'm' }], files, (p) => songs[p] ?? null)[0], 'FL', all).songs, ['A']);
const win = mapOf([{ path: 'C:\\Exports', name: 'Exports' }], [{ path: 'C:\\Exports\\Beats\\k.wav' }], () => 'K');
is('Windows', win[0].songs, [['Beats/k.wav', 'K']]);
is('and through it', lookIn(win[0], '', all).folders, [{ name: 'Beats', path: 'Beats', songs: 1 }]);
const odd = { device: 'd1', root: 'Käse & 100%', at: 'a#b/何?/x+y' };
is('any name fits in a page’s address', [placeIn(pathTo(odd).split('/').pop()), /^[\w/-]+$/.test(pathTo(odd))], [odd, true]);
console.log(`folder map: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
