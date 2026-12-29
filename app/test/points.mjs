// Checks bullet points that are to-dos (readPoint, writePoint in shared/types.ts).
// Run: node app/test/points.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-points-')), 'out.mjs');
await build({ entryPoints: [join(root, 'shared/types.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { readPoint, writePoint } = await import(pathToFileURL(out));

let ok = 0, bad = 0;
const is = (what, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { bad++; console.log('✗', what, a, 'instead of', b); } };

is('plain', readPoint('more bass'), { text: 'more bass', todo: false, done: false });
is('open', readPoint('[ ] more bass'), { text: 'more bass', todo: true, done: false });
is('done', readPoint('[x] more bass'), { text: 'more bass', todo: true, done: true });
is('capital X', readPoint('[X] more bass').done, true);
is('empty to-do', readPoint('[ ]'), { text: '', todo: true, done: false });
is('other brackets are text', readPoint('[hook] louder'), { text: '[hook] louder', todo: false, done: false });
is('only at the start', readPoint('see [ ] here').todo, false);
for (const p of ['more bass', '[ ] more bass', '[x] more bass', '[hook] louder', '']) is(`there and back: ${p}`, writePoint(readPoint(p)), p);

console.log(bad ? `${bad} failed` : `✔ ${ok} checks passed`);
process.exit(bad ? 1 : 0);
