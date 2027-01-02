// Faster and slower (shared/speed.ts): the pitch, the length, and whether what's in it stays on time. Run: node app/test/speed.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-speed-')), 'out.mjs');
await build({ entryPoints: [join(root, 'shared/speed.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'error' });
const m = await import(pathToFileURL(out));
let pass = 0, fail = 0;
const ok = (name, yes, got) => (yes ? pass++ : (fail++, console.log('FAIL', name, got)));

const R = 48_000;
const tone = (n, f) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / R));
const pitch = (x) => {
  let [n, first, last] = [0, 0, 0];
  for (let i = R / 2; i < x.length - R / 2; i++) if (x[i - 1] < 0 && x[i] >= 0) { last = i - 1 + x[i - 1] / (x[i - 1] - x[i]); if (!n++) first = last; }
  return ((n - 1) / (last - first)) * R;
};
for (const s of [0.5, 0.8, 0.99, 1.25, 2]) {
  const x = tone(R * 4, 220);
  const [kept] = await m.stretch([x], R, s);
  ok(`${s}: length`, kept.length === Math.round(x.length / s), kept.length);
  ok(`${s}: the pitch is kept`, Math.abs(pitch(kept) - 220) < 0.3, pitch(kept));
  const peaks = Array.from({ length: 100 }, (_, k) => Math.max(...kept.subarray(R / 2 + k * 500, R / 2 + k * 500 + 500)));
  ok(`${s}: as loud`, Math.max(...peaks) < 0.505 && Math.min(...peaks) > 0.49, peaks);
  const [tape] = await m.resample([x], s);
  let off = 0;
  for (let i = R / 2; i < tape.length - R / 2; i++) off = Math.max(off, Math.abs(tape[i] - 0.5 * Math.sin((2 * Math.PI * 220 * i * s) / R)));
  ok(`${s}: tape is exact`, off < 1e-4, off);
}
// Above what the file can hold once it's faster: gone, not folded back.
const high = await m.resample([tone(R * 2, 20_000)], 2);
ok('nothing folds back', high[0].subarray(2000, -2000).every((v) => Math.abs(v) < 1e-3));
ok('untouched at 1', (await m.resample([high[0]], 1))[0] === high[0]);
// Hits stay on time.
const hits = new Float32Array(R * 10);
for (let k = 0; k < 20; k++) for (let i = 0; i < 400; i++) hits[(k * R) / 2 + 1000 + i] = Math.sin(k * 99 + i * i) * Math.exp(-i / 60);
for (const s of [0.7, 1.3]) {
  const [y] = await m.stretch([hits], R, s);
  let worst = 0;
  for (let k = 0; k < 20; k++) {
    const t = ((k * R) / 2 + 1000) / s;
    let [loud, at] = [0, 0];
    for (let i = Math.max(0, Math.floor(t) - 3000); i < t + 3000; i++) if (Math.abs(y[i]) > loud) [loud, at] = [Math.abs(y[i]), i];
    worst = Math.max(worst, Math.abs(at - t) / R);
  }
  ok(`${s}: hits are on time`, worst < 0.011, worst);
}
ok('slider', m.speedAt(0) === 0.5 && m.speedAt(0.5) === 1 && m.speedAt(1) === 2 && m.speedAt(m.speedSpot(0.85)) === 0.85);
ok('words', m.speedSays(0.85, false, 140) === 'Was 140 BPM, 2.8 semitones lower', m.speedSays(0.85, false, 140));
ok('words, pitch kept', m.speedSays(2, true) === 'Same pitch' && m.speedSays(1, false, 140) === 'As it is');
// A tempo that's typed in.
for (const [bpm, want] of [[150, 157], [150, 75], [150, 300], [152.03, 76], [152.03, 304.1], [122, 99.5], [87.3, 140]]) {
  const x = m.speedFor(bpm, want);
  ok(`${want} from ${bpm}`, x >= 0.5 && x <= 2 && Math.abs(bpm * x - want) < 0.05, x);
}
ok('too slow, too fast, nothing', [74, 302, 0, NaN].every((x) => m.speedFor(150, x) === null));
ok('the tempo it has', m.speedFor(152.03, 152) === 1 && m.bpmText(152.03) === '152' && m.bpmRange(150) === '75 to 300 BPM');
ok('how fast, written', [1, 1.05, 157 / 150, 150.4 / 150, 0.5].map(m.speedText).join() === '1×,1.05×,1.05×,1.003×,0.5×', [1, 1.05, 157 / 150, 150.4 / 150].map(m.speedText));
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
// Not at once: Node can wait forever for a compiler that's still busy with the loops above.
setTimeout(() => process.exit(fail ? 1 : 0), 300);
