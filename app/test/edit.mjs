// The editor's clips: moving, cutting, gaps, zero crossings, and the file that comes out.
// Run: node app/test/edit.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-clips-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
await build({ stdin: { contents: `export * from './shared/edit'; export { readWav, wavHeader, encode, samplesOf } from './shared/wav';`, resolveDir: root }, bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'out.mjs'), logLevel: 'error' });
const m = await import(pathToFileURL(join(dir, 'out.mjs')));

let pass = 0, fail = 0;
const ok = (what, yes, info = '') => (yes ? pass++ : (fail++, console.log(`FAIL ${what} ${info}`)));
const is = (what, got, want) => ok(what, JSON.stringify(got) === JSON.stringify(want), `\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);

const R = 1000;
const src = (id, seconds, rate = R, timed = null) => ({ id, name: id, rate, frames: seconds * rate, timed });
const all = { a: src('a', 10), b: src('b', 4), c: src('c', 2), d: src('d', 3, 2000) };
const of = (id) => all[id];
const show = (e) => e.clips.map((c) => `${c.src}${c.in}-${c.out}@${Math.round(c.at * 1000) / 1000}`).join(' ');
const abc = m.addSources(m.EMPTY, [all.a, all.b, all.c], of);
const id = (e, i) => e.clips[i].id;

// ---- Placing
is('files go one after the other', show(abc), 'a0-10000@0 b0-4000@10 c0-2000@14');
is('to the front', show(m.moveClips(abc, [id(abc, 2)], -13, of)), 'c0-2000@0 a0-10000@2 b0-4000@12');
is('a little: springs back', show(m.moveClips(abc, [id(abc, 2)], -1.5, of)), show(abc));
is('a long one past a short one', show(m.moveClips(abc, [id(abc, 0)], 2.1, of)), 'b0-4000@0 a0-10000@4 c0-2000@14');
is('several at once', show(m.moveClips(abc, [id(abc, 1), id(abc, 2)], -9, of)), 'b0-4000@0 c0-2000@4 a0-10000@6');
is('number 1', show(m.numberClip(abc, id(abc, 2), 1, of)), 'c0-2000@0 a0-10000@2 b0-4000@12');
is('number 99 is last', show(m.numberClip(abc, id(abc, 0), 99, of)), 'b0-4000@0 c0-2000@4 a0-10000@6');
is('delete closes the gap', show(m.removeClips(abc, [id(abc, 1)], of)), 'a0-10000@0 c0-2000@10');

const free = m.setJoined(abc, false, of);
is('gaps allowed: nothing moves', show(free), show(abc));
const apart = m.moveClips(free, [id(free, 2)], 3, of);
is('gaps: moved away', show(apart), 'a0-10000@0 b0-4000@10 c0-2000@17');
is('gaps: delete leaves one', show(m.removeClips(apart, [id(apart, 1)], of)), 'a0-10000@0 c0-2000@17');
is('gaps: on the second half goes after', show(m.moveClips(apart, [id(apart, 2)], -4, of)), 'a0-10000@0 b0-4000@10 c0-2000@14');
is('gaps: on the first half goes before', show(m.moveClips(apart, [id(apart, 2)], -6.5, of)), 'a0-10000@0 c0-2000@10.5 b0-4000@12.5');
is('gaps: numbering keeps them', show(m.numberClip(apart, id(apart, 2), 2, of)), 'a0-10000@0 c0-2000@10 b0-4000@15');
is('closing gaps', show(m.setJoined(apart, true, of)), show(abc));

// ---- Cutting
const cut = m.sliceClip(abc, id(abc, 0), 4000, of);
is('slice', show(cut.edit), 'a0-4000@0 a4000-10000@4 b0-4000@10 c0-2000@14');
is('slice: too close to the end', m.sliceClip(abc, id(abc, 0), 9999, of).made, null);
is('slices sound like one', m.segmentsOf(cut.edit, of).length, 3);
const mutedOne = m.patchClips(cut.edit, [cut.made], { muted: true });
is('muted: left silent', m.segmentsOf(mutedOne, of).map((s) => [s.src, s.at, s.end]), [['a', 0, 4], ['b', 10, 14], ['c', 14, 16]]);
is('left edge, joined: the rest follows', show(m.trimClip(abc, id(abc, 0), 'in', 3000, of)), 'a3000-10000@0 b0-4000@7 c0-2000@11');
is('right edge', show(m.trimClip(abc, id(abc, 0), 'out', 5000, of)), 'a0-5000@0 b0-4000@5 c0-2000@9');
is('edge never past the file', show(m.trimClip(abc, id(abc, 0), 'out', 99999, of)), show(abc));
is('edge never past the other', m.trimClip(abc, id(abc, 0), 'in', 99999, of).clips[0].in, 9980);
const fa = m.trimClip(apart, id(apart, 2), 'in', 500, of);
is('left edge with gaps: stays put on the track', show(fa), 'a0-10000@0 b0-4000@10 c500-2000@17.5');
is('and comes back out', show(m.trimClip(fa, id(fa, 2), 'in', 0, of)), show(apart));
const tight = m.trimClip(free, id(free, 1), 'in', 1000, of);
is('not onto the neighbour', show(m.trimClip(tight, id(tight, 0), 'out', 10000, of)), show(tight));
const slipped = m.slipClip(cut.edit, cut.made, -1000, of);
is('slip', show(slipped), 'a0-4000@0 a3000-9000@4 b0-4000@10 c0-2000@14');
is('slip stops at the file', show(m.slipClip(cut.edit, cut.made, 500, of)), show(cut.edit));
is('copy lands behind', show(m.cloneClips(abc, [id(abc, 1)], of).edit), 'a0-10000@0 b0-4000@10 b0-4000@14 c0-2000@18');
is('keep parts', show(m.keepParts(abc, new Map([[id(abc, 0), [[1000, 2000], [5000, 6000]]], [id(abc, 1), []]]), of)), 'a1000-2000@0 a5000-6000@1 c0-2000@2');
is('start over', show(m.startOver(m.keepParts(abc, new Map([[id(abc, 0), []]]), of), of)), show(abc));

// ---- Zero crossings
const tone = (hz, rate, n, amp = 0.5, ph = 0) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate + ph));
const t48 = [tone(100, 48000, 48000, 0.5, 1), tone(100, 48000, 48000, 0.5, 1)];
for (const at of [5000, 12345, 31000]) {
  const z = m.zeroNear(t48, at, 48000);
  ok('on the way up, close by', t48[0][z - 1] < 0 && t48[0][z] >= 0 && Math.abs(z - at) <= 480, `${at} → ${z}`);
}
is('zero: the ends stay', [m.zeroNear(t48, 0, 48000), m.zeroNear(t48, 48000, 48000)], [0, 48000]);
const talk = new Float32Array(48000).fill(0);
talk.fill(0.3, 4800, 9600); talk.fill(0.3, 38400, 43200);
is('sound at the ends only', m.soundIn([talk], 0, 48000, 48000, { db: -60, room: 0 }), [[4800, 43200]]);
is('sound without the quiet middle', m.soundIn([talk], 0, 48000, 48000, { db: -60, room: 0.01, gap: 0.4 }), [[4320, 10080], [37920, 43680]]);
is('all silent', m.soundIn([new Float32Array(100)], 0, 100, 1000, { db: -60, room: 0 }), []);

// ---- The file
const wavOf = async (chs, rate, bits) => {
  const w = { rate, channels: chs.length, bits, float: false, frame: (chs.length * bits) / 8 };
  const bytes = Buffer.concat([m.wavHeader(w, chs[0].length), m.encode(chs, bits)]);
  const read = async (a, b) => new Uint8Array(bytes.subarray(a, b));
  return { wav: await m.readWav(bytes.length, read), read, bytes };
};
const files = { x: await wavOf([tone(220, 44100, 44100), tone(330, 44100, 44100)], 44100, 16), y: await wavOf([tone(440, 44100, 22050), tone(440, 44100, 22050)], 44100, 16), z: await wavOf([tone(100, 48000, 48000)], 48000, 24) };
for (const [k, f] of Object.entries(files)) all[k] = src(k, 0), all[k].rate = f.wav.rate, all[k].frames = f.wav.frames;
const samples = async (k, rate) => { const s = await m.samplesOf(files[k]); const from = files[k].wav.rate; if (rate === from) return s; return s.map((c) => Float32Array.from({ length: Math.round((c.length / from) * rate) }, (_, i) => c[Math.min(c.length - 1, Math.round((i * from) / rate))])); };
const out = async (e) => { const parts = []; for await (const b of m.render(e, of, (k) => files[k], samples)) parts.push(Buffer.from(b)); const bytes = Buffer.concat(parts); const read = async (a, b) => new Uint8Array(bytes.subarray(a, b)); return { bytes, wav: await m.readWav(bytes.length, read), read }; };

const whole = m.addSources(m.EMPTY, [all.x], of);
ok('whole file: the same bytes', (await out(whole)).bytes.equals(files.x.bytes));
const sliced = m.sliceClip(m.sliceClip(whole, id(whole, 0), 10000, of).edit, id(whole, 0), 5001, of).edit;
ok('sliced, not moved: still the same bytes', (await out(sliced)).bytes.equals(files.x.bytes));
const two = m.addSources(m.EMPTY, [all.x, all.y], of);
const joined = await out(two);
is('two alike: length and kind', [joined.wav.frames, joined.wav.rate, joined.wav.bits], [66150, 44100, 16]);
ok('two alike: copied', joined.bytes.subarray(44, 44 + 4 * 44000).equals(files.x.bytes.subarray(44, 44 + 4 * 44000)));
const mixed = await out(m.addSources(m.EMPTY, [all.x, all.z], of));
is('different kinds: the better rate, 24-bit', [mixed.wav.rate, mixed.wav.bits, mixed.wav.channels, mixed.wav.frames], [48000, 24, 2, 96000]);
const heard = await m.samplesOf(mixed);
ok('mono is on both sides', heard[1].subarray(60000, 60100).every((v, i) => Math.abs(v - heard[0][60000 + i]) < 1e-6) && Math.max(...heard[0].subarray(60000, 61000)) > 0.45);
const gappy = m.moveClips(m.setJoined(two, false, of), [id(two, 1)], 0.5, of);
const g = await m.samplesOf(await out(gappy));
ok('gap is silent', g[0].length === 88200 && g[0].subarray(44100, 66150).every((v) => v === 0));
const faded = await m.samplesOf(await out(m.patchClips(whole, [id(whole, 0)], { gain: 0.5, fadeIn: 0.1, fadeOut: 0.1 })));
ok('volume and fades', Math.max(...faded[0].subarray(20000, 24000)) < 0.2501 && Math.max(...faded[0].subarray(0, 400)) < 0.03 && Math.abs(faded[0][44099]) < 0.001);
const jump = (a) => a.reduce((x, v, i) => (i ? Math.max(x, Math.abs(v - a[i - 1])) : 0), 0);
const messy = m.keepParts(whole, new Map([[id(whole, 0), [[1234, 5000], [9999, 20001]]]]), of);
ok('cuts anywhere: no click', jump((await m.samplesOf(await out(messy)))[0]) < jump(tone(220, 44100, 44100)) * 1.6);

// ---- Bars
const timed = (bpm, startMs = 0, markers = []) => ({ bpm: null, bpmManual: false, bars: { bpm, beats: 4, startMs, markers } });
all.p = src('p', 32, 1000, timed(120, 0, [{ atMs: 0, name: 'Intro' }, { atMs: 16000, name: 'Drop' }]));
all.q = src('q', 32, 1000, timed(120, 500));
all.r = src('r', 32, 1000, timed(90));
const bars = (list, f = (e) => e) => m.barsOf(f(m.addSources(m.EMPTY, list.map(of), of)), of);
is('one song', [bars(['p']).bpm, bars(['p']).startMs, bars(['p']).markers.map((x) => x.name)], [120, 0, ['Intro', 'Drop']]);
is('drop first', bars(['p'], (e) => m.moveClips(m.sliceClip(e, id(e, 0), 16000, of).edit, [m.sliceClip(e, id(e, 0), 16000, of).edit.clips[0].id], 17, of)).markers.map((x) => [x.name, x.atMs]), [['Drop', 0], ['Intro', 16000]]);
is('another tempo: no count, sections stay', [bars(['p', 'r']).bpm, bars(['p', 'r']).markers.length], [null, 2]);
is('off the beat: no count', bars(['p', 'q']).bpm, null);
is('no bars known', bars(['b']), null);
is('names', m.clipNames([...m.sliceClip(m.addSources(m.EMPTY, [all.p], of), 'nope', 1, of).edit.clips, m.wholeClip(all.b), { ...m.wholeClip(all.b), name: 'X' }, { ...m.wholeClip(all.b), name: 'x' }], 'T', of), ['T Intro', 'T 2', 'X', 'x (2)']);

console.log(`edit: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
