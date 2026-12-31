// The playhead's clock (src/lib/playClock.ts). Run: node app/test/playclock.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-clock-')), 'out.mjs');
await build({ entryPoints: [join(root, 'app/src/lib/playClock.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { Clock } = await import(pathToFileURL(out));
let pass = 0, fail = 0;
const ok = (name, yes, got) => (yes ? pass++ : (fail++, console.log('FAIL', name, got)));

// Sound that starts 60 ms after the click, in blocks of 21 ms, seen 60 times a second.
const FRAME = 1000 / 60;
const sound = (ms, from = 10) => from + Math.max(0, Math.floor((ms - 60) / 21.3) * 0.0213);
const c = new Clock(10);
const line = [];
for (let i = 0; i < 180; i++) line.push(c.at(sound(i * FRAME), i * FRAME));
ok('waits for the sound', line.slice(0, 4).every((x) => x === 10), line.slice(0, 5));
ok('then goes at once', line[8] > 10.03, line[8]);
const steps = line.slice(30).map((x, i, all) => (i ? x - all[i - 1] : FRAME / 1000));
ok('evenly, although the sound goes in blocks', steps.every((s) => s > 0.013 && s < 0.021), [Math.min(...steps), Math.max(...steps)]);
ok('never back', line.every((x, i) => !i || x >= line[i - 1]));
ok('and keeps to it', line.every((x, i) => Math.abs(x - sound(i * FRAME)) < 0.035), Math.max(...line.map((x, i) => Math.abs(x - sound(i * FRAME)))));
const t = 180 * FRAME;
ok('a jump is a jump', Math.abs(c.at(sound(t, 42), t) - sound(t, 42)) < 1e-9);
let stopped;
for (let i = 181; i < 330; i++) stopped = c.at(sound(t, 42), i * FRAME);
ok('sound that stalls: it waits there', Math.abs(stopped - sound(t, 42)) < 0.001, stopped - sound(t, 42));
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
