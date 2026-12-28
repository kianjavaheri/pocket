// Tempo, key, loudness and peak from decoded PCM. Pure TypeScript (desktop/web); the iPhone runs
// the same steps in Swift (modules/pocket-analysis), so every device reports the same numbers.
//
//   Loudness: integrated LUFS per ITU-R BS.1770-4 (K-weighting, 400 ms blocks, -70/-10 LU gates).
//   Peak:     sample peak in dBFS.
//   Tempo:    spectral-flux onset envelope, scored over 60–200 BPM by autocorrelation (which
//             also peaks at half/third tempo) × a Fourier tempogram (which also peaks at double/
//             triple) — the product mostly agrees on the real tempo — and a preference near 125.
//             Nothing is called 200 or more, unless the half of it isn't a whole number (`settle`).
//   Key:      per-semitone spectrum (55 Hz–1.76 kHz) folded to chroma, correlated against the
//             Albrecht–Shanahan major/minor profiles.
//
// Tuned on ~250 labelled loops from sample packs: tempo matched 95% of full beats; key matched
// ~60% exactly, with most misses on the relative or neighbouring key (so it's editable).
//
// Tempo and key only look at up to two minutes from the middle of the song: plenty for a stable
// answer, and it keeps analysis well under a second for a typical bounce.

import type { AudioAnalysis } from '@shared/types';

const KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR = [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.08, 0.008, 0.081];
const MINOR = [0.22, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052];

const TARGET_SR = 11025;
const WINDOW_S = 120;

/** Yield to the event loop now and then so long analyses don't freeze the UI. */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export async function analyzeChannels(channels: Float32Array[], sampleRate: number): Promise<AudioAnalysis> {
  const peak = samplePeak(channels);
  const lufs = integratedLoudness(channels, sampleRate);
  await breathe();
  const mono = decimatedMono(channels, sampleRate);
  const bpm = await detectTempo(mono.samples, mono.rate);
  await breathe();
  const key = detectKey(mono.samples, mono.rate);
  return {
    bpm,
    key,
    lufs: lufs == null ? null : Math.round(lufs * 10) / 10,
    peakDb: peak > 0 ? Math.round(20 * Math.log10(peak) * 10) / 10 : null,
    sampleRate,
    channels: channels.length,
  };
}

// ---------------------------------------------------------------- peak + loudness

function samplePeak(channels: Float32Array[]): number {
  let m = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) {
    const v = Math.abs(ch[i]!);
    if (v > m) m = v;
  }
  return m;
}

/** BS.1770 K-weighting biquads for any sample rate (same derivation as libebur128). */
function kWeighting(fs: number) {
  let K = Math.tan((Math.PI * 1681.974450955533) / fs);
  const Vh = Math.pow(10, 3.999843853973347 / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let Q = 0.7071752369554196;
  let a0 = 1 + K / Q + K * K;
  const shelf = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  K = Math.tan((Math.PI * 38.13547087602444) / fs);
  Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const highpass = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [shelf, highpass];
}

export function integratedLoudness(channels: Float32Array[], fs: number): number | null {
  const step = Math.round(fs * 0.1); // 100 ms; blocks are 4 steps (400 ms) with 75% overlap
  const n = channels[0]?.length ?? 0;
  const steps = Math.floor(n / step);
  if (steps < 4) return null;
  const energy = new Float64Array(steps); // per 100 ms: sum over channels of Σ y²
  const [s1, s2] = kWeighting(fs);
  for (const ch of channels.slice(0, 2)) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; // shelf state
    let u1 = 0, u2 = 0, w1 = 0, w2 = 0; // high-pass state
    for (let s = 0; s < steps; s++) {
      let acc = 0;
      const end = (s + 1) * step;
      for (let i = s * step; i < end; i++) {
        const x = ch[i]!;
        const y = s1!.b0 * x + s1!.b1 * x1 + s1!.b2 * x2 - s1!.a1 * y1 - s1!.a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        const z = s2!.b0 * y + s2!.b1 * u1 + s2!.b2 * u2 - s2!.a1 * w1 - s2!.a2 * w2;
        u2 = u1; u1 = y; w2 = w1; w1 = z;
        acc += z * z;
      }
      energy[s]! += acc;
    }
  }
  const blocks: number[] = [];
  for (let b = 0; b + 4 <= steps; b++) blocks.push((energy[b]! + energy[b + 1]! + energy[b + 2]! + energy[b + 3]!) / (4 * step));
  const loud = (z: number) => -0.691 + 10 * Math.log10(z);
  const abs = blocks.filter((z) => z > 0 && loud(z) > -70);
  if (!abs.length) return null;
  const rel = loud(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const gated = abs.filter((z) => loud(z) > rel);
  return gated.length ? loud(gated.reduce((a, b) => a + b, 0) / gated.length) : null;
}

// ---------------------------------------------------------------- shared DSP

/** Mono mix of the middle WINDOW_S seconds, box-filtered down to ~11 kHz. */
function decimatedMono(channels: Float32Array[], fs: number): { samples: Float32Array; rate: number } {
  const n = channels[0]?.length ?? 0;
  const span = Math.min(n, Math.round(WINDOW_S * fs));
  const start = Math.floor((n - span) / 2);
  const d = Math.max(1, Math.round(fs / TARGET_SR));
  const out = new Float32Array(Math.floor(span / d));
  const used = channels.slice(0, 2);
  const scale = 1 / (d * used.length);
  for (let o = 0; o < out.length; o++) {
    let acc = 0;
    const base = start + o * d;
    for (const ch of used) for (let k = 0; k < d; k++) acc += ch[base + k]!;
    out[o] = acc * scale;
  }
  return { samples: out, rate: fs / d };
}

/** In-place iterative radix-2 FFT. `re`/`im` length must be a power of two. */
function fft(re: Float32Array, im: Float32Array, cos: Float32Array, sin: Float32Array, rev: Uint32Array) {
  const n = re.length;
  for (let i = 0; i < n; i++) {
    const j = rev[i]!;
    if (j > i) {
      let t = re[i]!; re[i] = re[j]!; re[j] = t;
      t = im[i]!; im[i] = im[j]!; im[j] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const stride = n / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * stride]!, wi = -sin[k * stride]!;
        const a = i + k, b = a + half;
        const tr = re[b]! * wr - im[b]! * wi;
        const ti = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - tr; im[b] = im[a]! - ti;
        re[a]! += tr; im[a]! += ti;
      }
    }
  }
}

function fftPlan(n: number) {
  const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let k = 0; k < n / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = Math.sin((2 * Math.PI * k) / n);
  }
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const hann = new Float32Array(n);
  for (let i = 0; i < n; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return { cos, sin, rev, hann, re: new Float32Array(n), im: new Float32Array(n) };
}

/** Magnitude spectra of hopped, Hann-windowed frames; calls `each(mags, frameIndex)`. */
async function spectra(x: Float32Array, n: number, hop: number, each: (mag: Float32Array, f: number) => void) {
  const p = fftPlan(n);
  const mag = new Float32Array(n / 2);
  const frames = Math.max(0, Math.floor((x.length - n) / hop) + 1);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < n; i++) {
      p.re[i] = x[off + i]! * p.hann[i]!;
      p.im[i] = 0;
    }
    fft(p.re, p.im, p.cos, p.sin, p.rev);
    for (let k = 0; k < n / 2; k++) mag[k] = Math.hypot(p.re[k]!, p.im[k]!);
    each(mag, f);
    if (f % 400 === 399) await breathe();
  }
  return frames;
}

// ---------------------------------------------------------------- tempo

export async function detectTempo(x: Float32Array, rate: number): Promise<number | null> {
  const N = 1024, HOP = 128;
  const fps = rate / HOP;
  if (x.length < rate * 8) return null; // too short to say
  const frames = Math.floor((x.length - N) / HOP) + 1;
  const flux = new Float32Array(frames);
  let prev = new Float32Array(N / 2);
  let next = new Float32Array(N / 2);
  await spectra(x, N, HOP, (mag, f) => {
    let s = 0;
    for (let k = 1; k < N / 2; k++) {
      const v = Math.log1p(100 * mag[k]!);
      next[k] = v;
      const d = v - prev[k]!;
      if (d > 0) s += d;
    }
    flux[f] = f === 0 ? 0 : s;
    [prev, next] = [next, prev];
  });

  // Remove the slow trend (moving average over ~0.5 s) and keep only rises.
  const w = Math.max(1, Math.round(fps * 0.25));
  const env = new Float32Array(frames);
  let run = 0;
  for (let i = 0; i < frames + w; i++) {
    if (i < frames) run += flux[i]!;
    if (i - 2 * w - 1 >= 0) run -= flux[i - 2 * w - 1]!;
    const c = i - w;
    if (c >= 0 && c < frames) {
      const lo = Math.max(0, c - w), hi = Math.min(frames - 1, c + w);
      env[c] = Math.max(0, flux[c]! - run / (hi - lo + 1));
    }
  }

  const maxLag = Math.ceil((fps * 60) / 50) * 4 + 2;
  const acf = new Float32Array(maxLag + 1);
  for (let l = 1; l <= maxLag; l++) {
    let s = 0;
    for (let i = l; i < frames; i++) s += env[i]! * env[i - l]!;
    acf[l] = s / (frames - l);
  }
  // ACF value near a lag (beats drift by a frame or two over a song).
  const near = (lag: number) => {
    const r = Math.max(1, lag * 0.02);
    let m = 0;
    for (let l = Math.floor(lag - r); l <= Math.ceil(lag + r); l++) if (l >= 1 && l <= maxLag) m = Math.max(m, acf[l]!);
    return m;
  };
  let mean = 0;
  for (let i = 0; i < frames; i++) mean += env[i]!;
  mean /= frames;
  // |DFT| of the onset envelope at the beat frequency (rotating phasor instead of cos/sin per sample).
  const tempogram = (bpm: number, from = 0, to = frames) => {
    const w = (2 * Math.PI * bpm) / 60 / fps;
    const cw = Math.cos(w), sw = Math.sin(w);
    let c = 1, s = 0, re = 0, im = 0;
    for (let i = from; i < to; i++) {
      const v = env[i]! - mean;
      re += v * c;
      im -= v * s;
      const nc = c * cw - s * sw;
      s = s * cw + c * sw;
      c = nc;
    }
    return Math.hypot(re, im) / (to - from);
  };
  /** The tempo near `bpm` to a few hundredths, in a part of the song. */
  const exact = (bpm: number, from: number, to: number) => {
    let at = bpm, most = 0;
    for (let i = -40; i <= 40; i++) {
      const b = bpm + i * 0.02;
      const m = tempogram(b, from, to) + tempogram(2 * b, from, to) + tempogram(4 * b, from, to);
      if (m > most) {
        most = m;
        at = b;
      }
    }
    return at;
  };
  /**
   * 100 BPM often scores best at 200, so from 200 up it's the half. Songs are made at whole tempos though:
   * one that holds 105.5 from start to end is really 211.
   */
  const settle = (found: number) => {
    const bpm = found >= 199.5 ? found / 2 : found;
    if (bpm < 100 || bpm > 110.5 || frames < fps * 30) return bpm;
    const mid = frames >> 1;
    const onHalf = (b: number) => Math.abs(b - Math.floor(b) - 0.5) < 0.12;
    const [a, b] = [exact(bpm, 0, mid), exact(bpm, mid, frames)];
    return onHalf(a) && onHalf(b) && Math.abs(a - b) < 0.12 ? Math.round(a + b) : bpm;
  };

  let best = 0, bestScore = 0;
  for (let bpm = 60; bpm <= 200; bpm += 0.5) {
    const lag = (60 * fps) / bpm;
    const periodicity = near(lag) + 0.5 * near(2 * lag) + 0.5 * near(4 * lag);
    const pulse = tempogram(bpm) + 0.5 * tempogram(2 * bpm);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 125) / 0.6, 2));
    const score = periodicity * pulse * prior;
    if (score > bestScore) {
      bestScore = score;
      best = bpm;
    }
  }
  if (!(bestScore > 0)) return null;
  return Math.round(settle(best));
}

// ---------------------------------------------------------------- key

export function detectKey(x: Float32Array, rate: number): string | null {
  const N = 8192, HOP = 4096;
  if (x.length < N * 4) return null;
  // FFT bin → MIDI note. Each note takes its strongest bin, so the upper octaves (many bins per
  // semitone) don't outweigh the bass (a couple of bins each) and drag the answer up a fifth.
  const bins: { k: number; note: number }[] = [];
  for (let k = 1; k < N / 2; k++) {
    const f = (k * rate) / N;
    if (f < 55 || f > 1760) continue;
    bins.push({ k, note: Math.round(69 + 12 * Math.log2(f / 440)) });
  }
  const p = fftPlan(N);
  const frames = Math.floor((x.length - N) / HOP) + 1;
  const chroma = new Float64Array(12);
  const notes = new Float64Array(128);
  const frameChroma = new Float64Array(12);
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < N; i++) {
      p.re[i] = x[off + i]! * p.hann[i]!;
      p.im[i] = 0;
    }
    fft(p.re, p.im, p.cos, p.sin, p.rev);
    notes.fill(0);
    for (const b of bins) notes[b.note] = Math.max(notes[b.note]!, Math.hypot(p.re[b.k]!, p.im[b.k]!));
    frameChroma.fill(0);
    let total = 0;
    for (let m = 0; m < 128; m++) {
      frameChroma[m % 12]! += notes[m]!;
      total += notes[m]!;
    }
    if (total <= 0) continue;
    // Each frame votes equally, so loud sections don't drown out the rest.
    for (let c = 0; c < 12; c++) chroma[c]! += frameChroma[c]! / total;
  }
  let best = -2, name: string | null = null;
  for (let root = 0; root < 12; root++) {
    for (const [profile, mode] of [[MAJOR, 'major'], [MINOR, 'minor']] as const) {
      const r = pearson(chroma, (i) => profile[(i - root + 12) % 12]!);
      if (r > best) {
        best = r;
        name = `${KEY_NAMES[root]} ${mode}`;
      }
    }
  }
  return best >= 0.3 ? name : null;
}

function pearson(a: Float64Array, b: (i: number) => number): number {
  let ma = 0, mb = 0;
  for (let i = 0; i < 12; i++) {
    ma += a[i]!;
    mb += b(i);
  }
  ma /= 12;
  mb /= 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i]! - ma, y = b(i) - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : -1;
}
