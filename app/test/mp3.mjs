// MP3s of the editor's sound, listened to with ffmpeg.
// Run: node app/test/mp3.mjs   (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-mp3-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
await build({ stdin: { contents: `export * from './app/src/lib/mp3'; export { encode } from './shared/wav';`, resolveDir: root }, alias: { '@shared': join(root, 'shared') }, external: ['@breezystack/lamejs'], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'out.mjs'), logLevel: 'error' });
symlinkSync(join(root, 'app/node_modules'), join(dir, 'node_modules'));
const { toMp3, mp3Rate, encode } = await import(pathToFileURL(join(dir, 'out.mjs')));

let pass = 0, fail = 0;
const ok = (what, yes, info = '') => (yes ? pass++ : (fail++, console.log(`FAIL ${what} ${info}`)));
const tone = (hz, rate, seconds, level) => Float32Array.from({ length: rate * seconds }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / rate));
/** How much of a frequency there is in it (0 to 1). */
const amount = (x, hz, rate) => { let a = 0, b = 0; x.forEach((v, i) => { a += v * Math.cos((2 * Math.PI * hz * i) / rate); b += v * Math.sin((2 * Math.PI * hz * i) / rate); }); return (2 * Math.hypot(a, b)) / x.length; };

ok('rates an MP3 can have', JSON.stringify([44100, 48000, 88200, 96000, 192000, 22050].map(mp3Rate)) === '[44100,48000,44100,48000,48000,44100]');
for (const [rate, n, bits] of [[44100, 2, 16], [48000, 2, 24], [44100, 1, 16], [32000, 2, 16]]) {
  const w = { rate, channels: n, bits, float: false, frame: (n * bits) / 8 };
  const all = Buffer.from(encode([tone(440, rate, 3, 0.5), tone(1000, rate, 3, 0.25)].slice(0, n), bits));
  let peak = 0;
  // In uneven pieces, like the ones it gets.
  const blocks = async function* () { for (let i = 0, k = 1; i < all.length; k++) { const size = w.frame * (997 * k); yield new Uint8Array(all.subarray(i, i + size)); i += size; } };
  const out = [];
  for await (const b of toMp3(blocks(), w, (p) => (peak = p))) out.push(Buffer.from(b));
  const f = join(dir, 'a.mp3');
  writeFileSync(f, Buffer.concat(out));
  const what = `${rate} Hz, ${n} ch, ${bits}-bit`;
  const [about] = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f])).streams;
  ok(`${what}: a real MP3`, about.codec_name === 'mp3' && +about.sample_rate === rate && about.channels === n && Math.abs(+about.bit_rate - 320000) < 2000, JSON.stringify(about));
  ok(`${what}: length`, Math.abs(+about.duration - 3) < 0.09, about.duration);
  ok(`${what}: peak`, Math.abs(peak - 0.5) < 0.01, peak);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'f32le', '-'], { maxBuffer: 1e9 });
  const x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const left = x.filter((_, i) => i % n === 0).subarray(rate, 2 * rate);
  ok(`${what}: sounds the same`, Math.abs(amount(left, 440, rate) - 0.5) < 0.01 && amount(left, 1000, rate) < 0.01);
  if (n === 2) ok(`${what}: and the other side`, Math.abs(amount(x.filter((_, i) => i % 2 === 1).subarray(rate, 2 * rate), 1000, rate) - 0.25) < 0.01);
}
console.log(`mp3: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
