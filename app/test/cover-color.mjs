// Checks how Pocket reads the color of a cover on an iPhone (app/src/lib/mainColor.ts): from its blurhash, and that it's
// about the color a browser finds in the image itself. Run: node app/test/cover-color.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-color-'));
await build({ entryPoints: [join(root, 'app/src/lib/mainColor.ts')], bundle: true, format: 'esm', outfile: join(dir, 'c.mjs'), logLevel: 'error' });
const { blurhashPixels, mainColor, rgb } = await import(pathToFileURL(join(dir, 'c.mjs')));
let pass = 0, fail = 0;
const ok = (what, yes, more = '') => (yes ? pass++ : (fail++, console.log(`FAIL ${what} ${more}`)));

// The other way round, as https://blurha.sh describes it.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const b83 = (n, l) => Array.from({ length: l }, (_, i) => DIGITS[Math.floor(n / 83 ** (l - 1 - i)) % 83]).join('');
const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const srgb = (v) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, Math.min(1, v)) ** (1 / 2.4) - 0.055) * 255);
function encode(px, side, nx, ny) {
  const parts = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const c = [0, 0, 0];
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        const f = Math.cos((Math.PI * i * (x + 0.5)) / side) * Math.cos((Math.PI * j * (y + 0.5)) / side);
        for (let k = 0; k < 3; k++) c[k] += f * lin(px[(y * side + x) * 4 + k]);
      }
      parts.push(c.map((v) => (v * (i || j ? 2 : 1) * (i && j ? 2 : 1)) / side ** 2));
    }
  const [dc, ...ac] = parts;
  const top = Math.max(...ac.flat().map(Math.abs));
  const q = Math.max(0, Math.min(82, Math.floor(top * 166 - 0.5)));
  const most = (q + 1) / 166;
  const part = (v) => Math.max(0, Math.min(18, Math.floor(Math.sign(v) * Math.sqrt(Math.abs(v) / most) * 9 + 9.5)));
  return b83(nx - 1 + (ny - 1) * 9, 1) + b83(q, 1) + b83(srgb(dc[0]) * 65536 + srgb(dc[1]) * 256 + srgb(dc[2]), 4) + ac.map((c) => b83(part(c[0]) * 361 + part(c[1]) * 19 + part(c[2]), 2)).join('');
}
const SIDE = 32;
const image = (at) => Uint8ClampedArray.from(Array.from({ length: SIDE * SIDE }, (_, i) => [...at((i % SIDE) / SIDE, Math.floor(i / SIDE) / SIDE), 255]).flat());
const hue = (c) => { const [r, g, b] = rgb(c); const max = Math.max(r, g, b), d = max - Math.min(r, g, b); return d ? 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) : null; };
const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

// One color all over comes back as it was.
for (const c of [[200, 40, 60], [20, 90, 200], [240, 200, 40], [128, 128, 128]]) {
  const px = blurhashPixels(encode(image(() => c), SIDE, 4, 4), 8);
  ok(`flat ${c}`, [...px].every((v, i) => (i % 4 === 3 ? v === 255 : Math.abs(v - c[i % 4]) <= 3)), [...px.slice(0, 4)]);
}
// Which side is which.
{
  const px = blurhashPixels(encode(image((x) => (x < 0.5 ? [230, 30, 30] : [30, 30, 230])), SIDE, 6, 6), 16);
  ok('left is red', px[0] > px[2] + 80);
  ok('right is blue', px[15 * 4 + 2] > px[15 * 4] + 80);
}
// The same color as from the image itself.
const covers = {
  'yellow on black': (x, y) => (Math.hypot(x - 0.5, y - 0.5) < 0.3 ? [235, 200, 50] : [12, 12, 14]),
  'sky over sand': (x, y) => (y < 0.6 ? [90, 150, 230] : [200, 180, 150]),
  'green shade': (x, y) => [30 + 40 * x, 120 + 90 * y, 60 + 30 * x],
  'pink corner': (x, y) => (x > 0.6 && y > 0.6 ? [235, 70, 160] : [60, 60, 64]),
};
for (const [name, at] of Object.entries(covers)) {
  const px = image(at);
  const real = mainColor(px);
  const here = mainColor(blurhashPixels(encode(px, SIDE, 6, 6), 24));
  ok(name, apart(hue(real), hue(here)) < 22, `${real} ${here}`);
}
ok('gray stays gray', mainColor(blurhashPixels(encode(image((x) => Array(3).fill(60 + 120 * x)), SIDE, 6, 6), 24)) === '#8A8A90');
rmSync(dir, { recursive: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
