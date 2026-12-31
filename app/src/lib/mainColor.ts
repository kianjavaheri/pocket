// Which color a cover has, from its pixels. (No imports: app/test/cover-color.mjs runs it as it is.)
export type Rgb = [number, number, number];
export const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
export const rgb = (c: string): Rgb => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as Rgb;

/** The color there's most of, where strong colors count for more than gray, black and white. */
export function mainColor(px: ArrayLike<number>): string {
  const bins = Array.from({ length: 13 }, () => ({ weight: 0, sum: [0, 0, 0] as Rgb }));
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    const c: Rgb = [px[i]!, px[i + 1]!, px[i + 2]!];
    const max = Math.max(...c);
    const min = Math.min(...c);
    const chroma = (max - min) / 255;
    const d = max - min || 1;
    const hue = max === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    // The last one is for what has no color to speak of.
    const bin = bins[chroma < 0.08 ? 12 : Math.floor(hue * 2) % 12]!;
    const weight = chroma < 0.08 ? 0.03 : chroma * chroma + 0.02;
    bin.weight += weight;
    c.forEach((v, j) => (bin.sum[j]! += v * weight));
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (!best.weight) return '#8A8A90';
  return even(best.sum.map((v) => v / best.weight) as Rgb);
}

/** As light and as strong as the colors of the covers with a letter, so white letters can be read on all of them. */
function even(c: Rgb): string {
  const max = Math.max(...c);
  const min = Math.min(...c);
  const mid = (max + min) / 2;
  if (max - min < 14) return '#8A8A90';
  // Scaled around its middle to a fixed lightness, with the spread kept within bounds.
  const spread = Math.min(1, ((max - min) / 255 / (1 - Math.abs((2 * mid) / 255 - 1) || 1)) * 1.1);
  const lightness = 0.66;
  const reach = Math.min(0.75, Math.max(0.3, spread)) * (1 - Math.abs(2 * lightness - 1)) * 255;
  return hex(c.map((v) => Math.max(0, Math.min(255, lightness * 255 + ((v - mid) / (max - min)) * reach))) as Rgb);
}

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const number = (s: string) => [...s].reduce((n, c) => n * 83 + DIGITS.indexOf(c), 0);
const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const shown = (v: number) => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};

/** The blurry little image a blurhash stands for (https://blurha.sh), `side` pixels wide and high. */
export function blurhashPixels(hash: string, side: number): Uint8ClampedArray {
  const size = number(hash[0]!);
  const nx = (size % 9) + 1;
  const ny = Math.floor(size / 9) + 1;
  const most = (number(hash[1]!) + 1) / 166;
  const swing = (v: number) => (Math.sign(v - 9) * ((v - 9) / 9) ** 2) * most;
  const parts = Array.from({ length: nx * ny }, (_, i): Rgb => {
    if (!i) {
      const n = number(hash.slice(2, 6));
      return [linear(n >> 16), linear((n >> 8) & 255), linear(n & 255)];
    }
    const n = number(hash.slice(4 + i * 2, 6 + i * 2));
    return [swing(Math.floor(n / 361)), swing(Math.floor(n / 19) % 19), swing(n % 19)];
  });
  const px = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const sum: Rgb = [0, 0, 0];
      parts.forEach((c, i) => {
        const much = Math.cos((Math.PI * (x + 0.5) * (i % nx)) / side) * Math.cos((Math.PI * (y + 0.5) * Math.floor(i / nx)) / side);
        for (let k = 0; k < 3; k++) sum[k]! += c[k]! * much;
      });
      px.set([shown(sum[0]), shown(sum[1]), shown(sum[2]), 255], (y * side + x) * 4);
    }
  }
  return px;
}
