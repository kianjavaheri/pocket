// WAV sound to FLAC: exactly the same sound in about two thirds of the room. Whatever plays FLAC plays these; how they're
// put together is in RFC 9639. (Stereo as sides or as middle and difference, fixed predictors, Rice codes.)
import { codec, type Wav } from '@shared/wav';

const SIZE = 4096;
/** Up to 2^5 groups in a block, each with a Rice code of its own. */
const MOST_PARTS = 5;

const crcTable = (bits: 8 | 16, poly: number) => {
  const top = 1 << (bits - 1);
  return Uint16Array.from({ length: 256 }, (_, i) => {
    let c = bits === 16 ? i << 8 : i;
    for (let k = 0; k < 8; k++) c = c & top ? (c << 1) ^ poly : c << 1;
    return c & ((1 << bits) - 1);
  });
};
const CRC8 = crcTable(8, 0x07);
const CRC16 = crcTable(16, 0x8005);

class Bits {
  bytes = new Uint8Array(1 << 16);
  n = 0;
  private acc = 0;
  private have = 0;
  /** Up to 25 bits at once. */
  put(value: number, bits: number) {
    this.acc = (this.acc << bits) | (value & ((1 << bits) - 1));
    this.have += bits;
    if (this.n + 4 > this.bytes.length) {
      const more = new Uint8Array(this.bytes.length * 2);
      more.set(this.bytes);
      this.bytes = more;
    }
    while (this.have >= 8) {
      this.have -= 8;
      this.bytes[this.n++] = this.acc >>> this.have;
    }
    this.acc &= (1 << this.have) - 1;
  }
  zeros(n: number) {
    for (; n > 16; n -= 16) this.put(0, 16);
    this.put(0, n);
  }
  even() {
    if (this.have) this.put(0, 8 - this.have);
  }
}

/** The best Rice code for `n` numbers that add up to `sum`, and how many bits they'd take. */
function rice(sum: number, n: number, most: number): { k: number; bits: number } {
  let k = 0;
  while (k < most && n * 2 ** (k + 1) < sum) k++;
  // Close by there's sometimes one that's a little smaller.
  const at = (x: number) => n * (x + 1) + sum / 2 ** x;
  if (k < most && at(k + 1) < at(k)) k++;
  return { k, bits: at(k) };
}

/** One channel of a block, worked out: what to write and about how long that gets. */
function plan(x: Int32Array, n: number, most: number) {
  let order = 0;
  if (n > 8) {
    // How far off each predictor is, all five in one go.
    const off = [0, 0, 0, 0, 0];
    for (let i = 4; i < n; i++) {
      const a = x[i]!, b = x[i - 1]!, c = x[i - 2]!, d = x[i - 3]!, e = x[i - 4]!;
      off[0]! += Math.abs(a);
      off[1]! += Math.abs(a - b);
      off[2]! += Math.abs(a - 2 * b + c);
      off[3]! += Math.abs(a - 3 * b + 3 * c - d);
      off[4]! += Math.abs(a - 4 * b + 6 * c - 4 * d + e);
    }
    order = off.indexOf(Math.min(...off));
  }
  // What's left after predicting, with the sign in the lowest bit.
  const rest = new Uint32Array(n);
  for (let i = order; i < n; i++) {
    const a = x[i]!;
    const r = order === 0 ? a : order === 1 ? a - x[i - 1]! : order === 2 ? a - 2 * x[i - 1]! + x[i - 2]! : order === 3 ? a - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]! : a - 4 * x[i - 1]! + 6 * x[i - 2]! - 4 * x[i - 3]! + x[i - 4]!;
    rest[i] = r >= 0 ? r * 2 : -r * 2 - 1;
  }
  let parts = MOST_PARTS;
  while (parts && (n % (1 << parts) || n >> parts <= order)) parts--;
  let sums = Array.from({ length: 1 << parts }, (_, p) => {
    const len = n >> parts;
    let sum = 0;
    for (let i = Math.max(order, p * len); i < (p + 1) * len; i++) sum += rest[i]!;
    return sum;
  });
  let best: { parts: number; codes: number[]; bits: number } | null = null;
  for (; ; parts--) {
    const len = n >> parts;
    const all = sums.map((sum, p) => rice(sum, p ? len : len - order, most));
    const bits = all.reduce((t, r) => t + r.bits + 5, 0);
    if (!best || bits < best.bits) best = { parts, codes: all.map((r) => r.k), bits };
    if (!parts) break;
    sums = Array.from({ length: sums.length / 2 }, (_, p) => sums[p * 2]! + sums[p * 2 + 1]!);
  }
  return { ...best!, order, rest, same: x.subarray(1, n).every((v) => v === x[0]) };
}

function writeChannel(out: Bits, x: Int32Array, n: number, bits: number, p: ReturnType<typeof plan>, wide: boolean) {
  const raw = (v: number) => {
    // Too many bits for one go.
    out.put(v >> 16, bits - 16);
    out.put(v, 16);
  };
  if (p.same) {
    out.put(0, 8);
    return raw(x[0]!);
  }
  if (p.bits >= n * bits) {
    out.put(1 << 1, 8);
    for (let i = 0; i < n; i++) raw(x[i]!);
    return;
  }
  out.put((8 + p.order) << 1, 8);
  for (let i = 0; i < p.order; i++) raw(x[i]!);
  out.put(wide ? 1 : 0, 2);
  out.put(p.parts, 4);
  const len = n >> p.parts;
  p.codes.forEach((k, part) => {
    out.put(k, wide ? 5 : 4);
    for (let i = Math.max(p.order, part * len); i < (part + 1) * len; i++) {
      const v = p.rest[i]!;
      out.zeros(v >>> k);
      out.put(1, 1);
      if (k > 16) out.put((v >>> 16) & ((1 << (k - 16)) - 1), k - 16);
      if (k) out.put(v & (k > 16 ? 0xffff : (1 << k) - 1), Math.min(16, k));
    }
  });
}

/** `blocks`: samples as they'd be in a 16 or 24-bit WAV, without its header. `total`: how many there are. */
export async function* toFlac(blocks: AsyncIterable<Uint8Array>, w: Pick<Wav, 'rate' | 'channels' | 'bits' | 'float' | 'frame'>, total: number): AsyncGenerator<Uint8Array> {
  if (w.float || (w.bits !== 16 && w.bits !== 24)) throw new Error('A FLAC file is 16 or 24-bit.');
  const { rate, channels, bits } = w;
  const head = new Bits();
  for (const c of 'fLaC') head.put(c.charCodeAt(0), 8);
  // The only piece of information there is, so also the last one.
  head.put(0x80, 8);
  head.put(34, 24);
  head.put(SIZE, 16);
  head.put(SIZE, 16);
  // Smallest and largest block, and the checksum of all the sound: "not known" is allowed.
  head.zeros(48);
  head.put(rate, 20);
  head.put(channels - 1, 3);
  head.put(bits - 1, 5);
  head.put(Math.floor(total / 2 ** 32), 4);
  head.put(total / 65536, 16);
  head.put(total, 16);
  head.zeros(128);
  yield head.bytes.slice(0, head.n);

  const { get } = codec(w);
  const top = 2 ** (bits - 1);
  const size = bits / 8;
  const x = Array.from({ length: channels }, () => new Int32Array(SIZE));
  let have = 0;
  let count = 0;

  const block = (n: number) => {
    const out = new Bits();
    const wide = bits > 16;
    const most = wide ? 30 : 14;
    let how = channels - 1;
    let sides = x.map((c) => ({ x: c, bits, p: plan(c, n, most) }));
    if (channels === 2) {
      const [l, r] = x as [Int32Array, Int32Array];
      const diff = new Int32Array(n);
      const mid = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        diff[i] = l[i]! - r[i]!;
        mid[i] = (l[i]! + r[i]!) >> 1;
      }
      const d = { x: diff, bits: bits + 1, p: plan(diff, n, most) };
      const m = { x: mid, bits, p: plan(mid, n, most) };
      const [a, b] = sides as [typeof d, typeof d];
      const ways = [
        { how: 1, sides: [a, b] },
        { how: 8, sides: [a, d] },
        { how: 9, sides: [d, b] },
        { how: 10, sides: [m, d] },
      ];
      const long = (s: (typeof ways)[number]) => s.sides.reduce((t, y) => t + Math.min(y.p.bits, n * y.bits), 0);
      ({ how, sides } = ways.reduce((s, t) => (long(t) < long(s) ? t : s)));
    }
    out.put(0xfff8, 16);
    out.put(n === SIZE ? 12 : 7, 4);
    out.put(0, 4);
    out.put(how, 4);
    out.put(bits === 16 ? 4 : 6, 3);
    out.put(0, 1);
    // Which block it is, written the way UTF-8 writes characters.
    if (count < 0x80) out.put(count, 8);
    else {
      const more = count < 0x800 ? 1 : count < 0x10000 ? 2 : count < 0x200000 ? 3 : 4;
      out.put(((0xff00 >> (more + 1)) & 0xff) | (count >> (6 * more)), 8);
      for (let i = more - 1; i >= 0; i--) out.put(0x80 | ((count >> (6 * i)) & 0x3f), 8);
    }
    if (n !== SIZE) out.put(n - 1, 16);
    let crc = 0;
    for (let i = 0; i < out.n; i++) crc = CRC8[crc ^ out.bytes[i]!]!;
    out.put(crc, 8);
    for (const s of sides) writeChannel(out, s.x, n, s.bits, s.p, wide);
    out.even();
    crc = 0;
    for (let i = 0; i < out.n; i++) crc = ((crc << 8) & 0xffff) ^ CRC16[(crc >> 8) ^ out.bytes[i]!]!;
    out.put(crc, 16);
    count++;
    return out.bytes.slice(0, out.n);
  };

  let left = total;
  for await (const b of blocks) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    // (A WAV may end in one byte that only fills it up.)
    const frames = Math.min(left, Math.floor(b.length / w.frame));
    left -= frames;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) x[c]![have] = get(v, i * w.frame + c * size) * top;
      if (++have < SIZE) continue;
      have = 0;
      yield block(SIZE);
    }
  }
  if (have) yield block(have);
}
