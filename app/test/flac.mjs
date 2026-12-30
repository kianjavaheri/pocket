// FLACs of the editor's sound, unpacked with ffmpeg: every sample has to come out as it went in.
// Run: node app/test/flac.mjs   (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-flac-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
await build({ stdin: { contents: `export * from './app/src/lib/flac'; export { encode } from './shared/wav';`, resolveDir: root }, alias: { '@shared': join(root, 'shared') }, bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'out.mjs'), logLevel: 'error' });
const { toFlac, encode } = await import(pathToFileURL(join(dir, 'out.mjs')));

let pass = 0, fail = 0;
const ok = (what, yes, info = '') => (yes ? pass++ : (fail++, console.log(`FAIL ${what} ${info}`)));
const make = (n, fn) => Float32Array.from({ length: n }, (_, i) => fn(i));
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const sounds = {
  music: (n) => [make(n, (i) => 0.4 * Math.sin(i / 20) + 0.2 * Math.sin(i / 3.1) + 0.02 * rnd()), make(n, (i) => 0.4 * Math.sin(i / 20) + 0.1 * Math.sin(i / 7) + 0.02 * rnd())],
  noise: (n) => [make(n, rnd), make(n, rnd)],
  silence: (n) => [new Float32Array(n), new Float32Array(n)],
  'as loud as it gets': (n) => [make(n, (i) => (i % 2 ? 1 : -1)), make(n, (i) => (i % 2 ? -1 : 1))],
  'one click': (n) => [make(n, (i) => (i === 5000 ? 1 : 0)), make(n, (i) => (i === 5001 ? -1 : 0))],
  'nearly nothing': (n) => [make(n, (i) => (i % 900 === 0 ? 1 / 32768 : 0)), make(n, () => 0.25)],
};
const cases = [];
for (const [name, sound] of Object.entries(sounds)) for (const bits of [16, 24]) cases.push([name, sound, 44100, 2, bits, 50_001]);
cases.push(['music', sounds.music, 48000, 1, 24, 8192], ['music', sounds.music, 96000, 2, 24, 4096 * 140 + 3], ['music', sounds.music, 192000, 2, 16, 7], ['music', sounds.music, 44100, 2, 16, 1], ['music', sounds.music, 44100, 2, 24, 4096 * 2100]);
for (const [name, sound, rate, n, bits, frames] of cases) {
  const w = { rate, channels: n, bits, float: false, frame: (n * bits) / 8 };
  const all = Buffer.from(encode(sound(frames).slice(0, n), bits));
  // In uneven pieces, and with the byte that fills up a WAV.
  const blocks = async function* () { for (let i = 0, k = 1; i < all.length; k++) { const size = w.frame * (997 * k); yield new Uint8Array(all.subarray(i, i + size)); i += size; } yield new Uint8Array(1); };
  const out = [];
  for await (const b of toFlac(blocks(), w, frames)) out.push(Buffer.from(b));
  const f = join(dir, 'a.flac');
  writeFileSync(f, Buffer.concat(out));
  const what = `${name}, ${rate} Hz, ${n} ch, ${bits}-bit, ${frames} samples`;
  try {
    const [about] = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f])).streams;
    ok(`${what}: a real FLAC`, about.codec_name === 'flac' && +about.sample_rate === rate && about.channels === n && +about.bits_per_raw_sample === bits && Math.abs(+about.duration - frames / rate) < 1e-3, JSON.stringify(about));
    const back = execFileSync('ffmpeg', ['-v', 'error', '-err_detect', 'crccheck+bitstream+buffer+explode', '-i', f, '-f', `s${bits}le`, '-c:a', `pcm_s${bits}le`, '-'], { maxBuffer: 1e9 });
    ok(`${what}: the same sound`, back.equals(all), `${back.length} of ${all.length}`);
  } catch (e) {
    ok(`${what}: opens`, false, String(e).slice(0, 300));
  }
  const size = Buffer.concat(out).length / all.length;
  if (name === 'music' && frames > 40_000) ok(`${what}: smaller`, size < (bits === 16 ? 0.8 : 0.85), size);
  if (name === 'noise') ok(`${what}: never much bigger`, size < 1.01, size);
  if (name === 'silence') ok(`${what}: next to nothing`, size < 0.01, size);
}
console.log(`flac: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
