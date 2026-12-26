// Cutting WAVs and finding the sound in videos, on real files made with ffmpeg.
// Run: node app/test/editing.mjs   (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, openSync, readSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-edit-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
await build({
  stdin: { contents: `export * from './shared/wav'; export * from './shared/mp4'; export { readWavBars, carryBars } from './shared/bars'; export * from './app/src/lib/pieces';`, resolveDir: root },
  bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'out.mjs'), logLevel: 'error',
});
const { readWav, wavHeader, encode, cut, findSound, cutBars, secondsOf, readAudioTrack, aacFile, pcmBytes, readWavBars, carryBars, wholeSong, splitAt, joinBefore, pieceNames, MAX_PIECES } = await import(pathToFileURL(join(dir, 'out.mjs')));

let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const near = (what, got, want, by) => (Math.abs(got - want) <= by ? pass++ : (fail++, console.log(`FAIL ${what}: got ${got}, want ${want} ± ${by}`)));
const throws = async (what, fn) => { try { await fn(); fail++; console.log(`FAIL ${what}: didn't throw`); } catch { pass++; } };

const f = (name) => join(dir, name);
const ff = (...args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1e9 });
let bytesRead = 0;
const open = (path) => {
  const fd = openSync(path, 'r'), size = statSync(path).size;
  return { size, read: async (a, b) => { const buf = Buffer.alloc(Math.max(0, Math.min(b, size) - a)); readSync(fd, buf, 0, buf.length, a); bytesRead += buf.length; return new Uint8Array(buf); } };
};
const openWav = async (path) => { const { size, read } = open(path); return { wav: await readWav(size, read), read }; };
const collect = async (gen) => { const out = []; for await (const b of gen) out.push(Buffer.from(b)); return Buffer.concat(out); };
/** What ffmpeg hears: mono floats. */
const listen = (path, rate = 48000) => { const b = ff('-i', path, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

// ---- WAV: every kind, cut to the sample.
const TONE = ['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(330*2*PI*t)|0.4*sin(550*2*PI*t):s=44100:d=3'];
for (const [name, bits, float] of [['pcm_u8', 8], ['pcm_s16le', 16], ['pcm_s24le', 24], ['pcm_s32le', 32], ['pcm_f32le', 32, true], ['pcm_f64le', 64, true]]) {
  ff(...TONE, '-c:a', name, f(`${name}.wav`));
  const w = await openWav(f(`${name}.wav`));
  is(`${name} is understood`, [w.wav.rate, w.wav.channels, w.wav.bits, w.wav.float, w.wav.frames], [44100, 2, bits, !!float, 132300]);
  const out = await collect(cut(w, 1, 2));
  writeFileSync(f('cut.wav'), out);
  const back = await openWav(f('cut.wav'));
  is(`${name} cut: same kind, right length`, [back.wav.rate, back.wav.bits, back.wav.float, back.wav.frames], [44100, bits, !!float, 44100]);
  const src = readFileSync(f(`${name}.wav`));
  const at = w.wav.dataStart + 44100 * w.wav.frame, skip = 200 * w.wav.frame, n = 43700 * w.wav.frame;
  is(`${name} cut: the middle is the same bytes`, out.subarray(44 + skip, 44 + skip + n).equals(src.subarray(at + skip, at + skip + n)), true);
  const heard = listen(f('cut.wav'), 44100);
  is(`${name} cut: ffmpeg reads it`, heard.length, 44100);
  near(`${name} starts from nothing`, heard[0], 0, 0.01);
  near(`${name} ends in nothing`, heard.at(-1), 0, 0.01);
}
{
  const w = await openWav(f('pcm_s24le.wav'));
  const whole = await collect(cut(w, 0, 99));
  const src = readFileSync(f('pcm_s24le.wav'));
  is('uncut edges are left alone', whole.subarray(44).equals(src.subarray(w.wav.dataStart, w.wav.dataStart + w.wav.frames * w.wav.frame)), true);
  const parts = await Promise.all([[0, 0.777], [0.777, 1.5], [1.5, 3]].map(([a, b]) => collect(cut(w, a, b))));
  is('pieces add up to the whole', parts.reduce((n, p) => n + (p.length - 44) / 6, 0), w.wav.frames);
  await throws('nothing to cut', () => collect(cut(w, 2, 2)));
  // A mono 24-bit file with an odd number of bytes needs one more.
  ff('-f', 'lavfi', '-i', 'sine=d=1:r=44100', '-c:a', 'pcm_s24le', '-ac', '1', f('mono.wav'));
  const odd = await collect(cut(await openWav(f('mono.wav')), 0, 101 / 44100));
  is('odd length is padded', [odd.length, odd.readUInt32LE(4), odd.readUInt32LE(40)], [44 + 304, 36 + 304, 303]);
}
is('not a WAV', await readWav(400, async (a, b) => new Uint8Array(Buffer.from('ID3'.padEnd(400)).subarray(a, b))), null);
ff(...TONE, '-c:a', 'adpcm_ms', f('adpcm.wav'));
is('compressed WAV: not cut as if it were plain', (await openWav(f('adpcm.wav'))).wav, null);
{
  const src = readFileSync(f('pcm_s16le.wav')).subarray(0, 100_001);
  const w = await readWav(src.length, async (a, b) => new Uint8Array(src.subarray(a, b)));
  is('a render that was cut off: only what is there', w.frames, Math.floor((100_001 - w.dataStart) / 4));
}
{
  const ch = [Float32Array.of(0, 0.5, -1, 1.5), Float32Array.of(0.25, -0.5, 1, -2)];
  for (const bits of [16, 24]) {
    const frame = (2 * bits) / 8;
    const bytes = Buffer.concat([wavHeader({ rate: 48000, channels: 2, bits, float: false, frame }, 4), encode(ch, bits)]);
    writeFileSync(f('enc.wav'), bytes);
    const b = ff('-i', f('enc.wav'), '-f', 'f32le', '-');
    is(`encode ${bits}`, [...new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))].map((x) => Math.round(x * 100) / 100), [0, 0.25, 0.5, -0.5, -1, 1, 1, -1]);
  }
}

// ---- Silence.
ff('-f', 'lavfi', '-i', `aevalsrc='if(between(t,1.5,4),0.5*sin(440*2*PI*t),0.0001*sin(99*t))':s=48000:d=6`, '-c:a', 'pcm_s24le', f('quiet.wav'));
{
  const w = await openWav(f('quiet.wav'));
  const s = await findSound(w);
  near('sound starts', s.start, 1.49, 0.002);
  near('sound ends', s.end, 4.01, 0.002);
  ff('-f', 'lavfi', '-i', 'anullsrc=d=2', '-c:a', 'pcm_s16le', f('none.wav'));
  is('all silence', await findSound(await openWav(f('none.wav'))), null);
  is('no silence', await findSound(await openWav(f('pcm_s16le.wav'))), { start: 0, end: 3 });
}

// ---- Bars of a piece. 120 BPM: a bar is 2 s.
const song = { bpm: 120, bpmManual: false, bars: { bpm: 120, beats: 4, startMs: 500, markers: [{ atMs: 500, name: 'Intro' }, { atMs: 16500, name: 'Drop' }, { atMs: 32500, name: 'Outro' }] } };
is('cut on a bar: counts from 1 there', cutBars(song, 16.5, 32.5), { bpm: 120, beats: 4, startMs: 0, markers: [{ atMs: 0, name: 'Drop' }], manual: true });
is('cut inside a bar: bar 1 is the next line', cutBars(song, 17, 40).startMs, 1500);
is('only the end cut: the bars stay', cutBars(song, 0, 20).startMs, 500);
is('silence off the front', cutBars(song, 0.4, 40).startMs, 100);
is('nothing known, nothing said', cutBars({ bpm: 97, bpmManual: false, bars: null }, 1, 2), null);
is('a typed tempo comes along', cutBars({ bpm: 97, bpmManual: true, bars: null }, 1, 2), { bpm: 97, beats: 4, startMs: null, markers: [], manual: true });
is('kept as they are on upload', carryBars(cutBars(song, 16.5, 32.5), song.bars, false).startMs, 0);
is('a cut file says nothing itself', (await readWavBars(44, async (a, b) => wavHeader({ rate: 44100, channels: 2, bits: 16, float: false, frame: 4 }, 0).subarray(a, b))).bpm, null);

// ---- Sound out of videos.
const PIC = ['-f', 'lavfi', '-i', 'testsrc=d=5:s=320x240:r=30'];
const SND = ['-f', 'lavfi', '-i', `aevalsrc='0.5*sin(2*PI*(200+100*t)*t)|0.3*sin(2*PI*700*t)':s=48000:d=5`];
const H264 = ['-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-shortest'];
/** How well two sounds match at the best offset, and that offset in samples. */
function match(a, b) {
  let best = [0, 0];
  for (let lag = -3000; lag <= 3000; lag += 1) {
    let [ab, aa, bb] = [0, 0, 0];
    for (let i = 48000; i < 190000; i += 37) { const x = a[i], y = b[i + lag]; ab += x * y; aa += x * x; bb += y * y; }
    const c = ab / Math.sqrt(aa * bb);
    if (c > best[0]) best = [c, lag];
  }
  return best;
}
const original = (ff(...PIC, ...SND, ...H264, '-c:a', 'pcm_s16le', f('orig.mov')), listen(f('orig.mov')));
for (const [name, ...how] of [
  ['clip.mp4', '-c:a', 'aac'], ['clip.mov', '-c:a', 'aac'], ['late.mp4', '-c:a', 'aac', '-movflags', '+faststart'], ['mono44.mp4', '-c:a', 'aac', '-ar', '44100', '-ac', '1'],
]) {
  ff(...PIC, ...SND, ...H264, ...how, f(name));
  const { size, read } = open(f(name));
  const t = await readAudioTrack(size, read);
  const mono = name.startsWith('mono');
  is(`${name}: found`, [t?.kind, t?.rate, t?.channels], ['aac', mono ? 44100 : 48000, mono ? 1 : 2]);
  writeFileSync(f('x.aac'), await collect(aacFile(t, read)));
  const [c, lag] = match(original, listen(f('x.aac')));
  near(`${name}: sounds the same`, c, 1, 0.02);
  near(`${name}: in the right place`, lag, 1024, 1100);
}
for (const [name, ...how] of [['le.mov', '-c:a', 'pcm_s16le'], ['be.mov', '-c:a', 'pcm_s16be'], ['b24.mov', '-c:a', 'pcm_s24be'], ['l24.mov', '-c:a', 'pcm_s24le'], ['fl.mov', '-c:a', 'pcm_f32le'], ['hi.mov', '-c:a', 'pcm_s24le', '-ar', '96000'], ['iso.mp4', '-c:a', 'pcm_s16le']]) {
  ff(...PIC, ...SND, ...H264, ...how, f(name));
  const { size, read } = open(f(name));
  const t = await readAudioTrack(size, read);
  is(`${name}: found`, t?.kind, 'pcm');
  if (t?.kind !== 'pcm') continue;
  const data = await collect(pcmBytes(t, read));
  const frame = (t.channels * t.bits) / 8;
  writeFileSync(f('x.wav'), Buffer.concat([wavHeader({ ...t, frame }, data.length / frame), data]));
  const [c, lag] = match(original, listen(f('x.wav')));
  near(`${name}: exactly the same`, c, 1, 0.0005);
  near(`${name}: in the right place`, lag, 0, 1);
}
ff(...PIC, ...H264, f('mute.mp4'));
{ const { size, read } = open(f('mute.mp4')); is('a video without sound', await readAudioTrack(size, read), 'none'); }
ff(...PIC, ...SND, '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-shortest', f('a.webm'));
{ const { size, read } = open(f('a.webm')); is('WebM: left to the browser', await readAudioTrack(size, read), null); }
ff(...PIC, ...SND, ...H264, '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov', f('frag.mp4'));
{ const { size, read } = open(f('frag.mp4')); is('fragments: left to the browser', await readAudioTrack(size, read), null); }
{
  // A big picture track is never read.
  ff('-f', 'lavfi', '-i', 'nullsrc=s=1280x720:d=5,geq=random(1)*255:128:128', ...SND, ...H264, '-b:v', '60M', '-c:a', 'aac', f('big.mp4'));
  const { size, read } = open(f('big.mp4'));
  bytesRead = 0;
  const t = await readAudioTrack(size, read);
  await collect(aacFile(t, read));
  is(`reads only the sound (${bytesRead} of ${size})`, size > 5e6 && bytesRead < size / 20, true);
}
{ // Junk doesn't hang or throw.
  const junk = Buffer.alloc(5000, 7); junk.write('ftyp', 4); junk.writeUInt32BE(20, 0);
  is('junk', await readAudioTrack(5000, async (a, b) => new Uint8Array(junk.subarray(a, b))), null);
}
// ---- Chopping.
{
  const spans = (ps) => ps.map((p) => [p.start, p.end]);
  let p = splitAt(wholeSong(60), [20, 40, 20.1, 0, 60, 59.9]);
  is('cuts, minus the ones too close', spans(p), [[0, 20], [20, 40], [40, 60]]);
  is('in any order', spans(splitAt(wholeSong(60), [40, 20])), [[0, 20], [20, 40], [40, 60]]);
  is('named by section, or numbered', pieceNames(p, 'song', [{ atMs: 20000, name: 'Drop' }]), ['song part 1', 'song Drop', 'song part 3']);
  is('no two names the same', pieceNames(p.map((x) => ({ ...x, name: 'Hit' })), 'song', []), ['Hit', 'Hit 2', 'Hit 3']);
  p = splitAt(p.map((x, i) => ({ ...x, skip: i === 1 })), [30]);
  is('both halves of a skipped piece stay skipped', p.map((x) => !!x.skip), [false, true, true, false]);
  is('joined again', spans(joinBefore(p, p[2].id)), [[0, 20], [20, 40], [40, 60]]);
  is('nothing before the first', joinBefore(p, p[0].id), p);
  is('not endless', splitAt(wholeSong(1000), Array.from({ length: 900 }, (_, i) => i + 1)).length, MAX_PIECES);
}
near('seconds', secondsOf({ rate: 100, frames: 250 }), 2.5, 0);
console.log(`editing: ${pass} passed${fail ? `, ${fail} FAILED` : ''}`);
process.exit(fail ? 1 : 0);
