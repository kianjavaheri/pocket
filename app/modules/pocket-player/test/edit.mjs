// The iPhone editor's sound, checked on this Mac: the file EditMixer.swift writes against the one the
// computer's editor makes (shared/edit.ts), and what it plays against that file. Needs ffmpeg and Xcode.
// Run: node app/modules/pocket-player/test/edit.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const root = resolve(here, '../../../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-mixer-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const f = (n) => join(dir, n);
await build({ stdin: { contents: `export * from './shared/edit'; export { readWav, samplesOf } from './shared/wav';`, resolveDir: root }, bundle: true, format: 'esm', platform: 'node', outfile: f('out.mjs'), logLevel: 'error' });
const m = await import(pathToFileURL(f('out.mjs')));

const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);
const noise = (seed, rate, kind, ch = 2) => ff('-f', 'lavfi', '-i', `anoisesrc=d=7:a=0.4:seed=${seed}:r=${rate}`, '-ac', String(ch), '-c:a', kind, f(`${kind}-${rate}-${ch}-${seed}.wav`));
const files = {};
for (const [seed, rate, kind, ch] of [[1, 44100, 'pcm_s24le', 2], [2, 44100, 'pcm_s24le', 2], [3, 48000, 'pcm_s16le', 2], [4, 48000, 'pcm_f32le', 2], [5, 44100, 'pcm_s16le', 1], [6, 44100, 'pcm_u8', 2], [7, 44100, 'pcm_s24le', 1]]) {
  noise(seed, rate, kind, ch);
  const path = f(`${kind}-${rate}-${ch}-${seed}.wav`);
  const fd = openSync(path, 'r');
  const read = async (a, b) => { const buf = Buffer.alloc(b - a); return new Uint8Array(buf.subarray(0, readSync(fd, buf, 0, b - a, a))); };
  const wav = await m.readWav(statSync(path).size, read);
  files[seed] = { path, wav, read, src: { id: String(seed), name: path, rate, frames: wav.frames, timed: null } };
}
const of = (id) => files[id].src;

/** Files cut up, put in another order, quieter, faded. */
function mess(ids) {
  let e = m.addSources(m.EMPTY, ids.map(of), of);
  e = m.sliceClip(e, e.clips[0].id, 100_003, of).edit;
  e = m.trimClip(e, e.clips[1].id, 'in', 140_017, of);
  e = m.numberClip(e, e.clips[0].id, 99, of);
  e = m.patchClips(e, [e.clips[1].id], { gain: 0.61, fadeIn: 0.4, fadeOut: 1.3 });
  return e;
}
const cases = [];
const add = async (name, e, rate) => {
  const out = [];
  for await (const b of m.render(e, of, (id) => files[id], () => { throw new Error('not the same kind'); })) out.push(Buffer.from(b));
  const w = files[e.clips[0].src].wav;
  const want = f(`want-${cases.length}.wav`);
  writeFileSync(want, Buffer.concat(out));
  cases.push({ name, want, rate: rate ?? w.rate, channels: w.channels, bits: w.bits, float: w.float, exact: true, pieces: m.piecesOf(e, of, w.rate).map((p) => ({ ...p, path: files[p.src].path })) });
};
await add('24-bit, two files', mess([1, 2]));
await add('16-bit', mess([3]));
await add('float', mess([4]));
await add('one channel', mess([5]));
await add('8-bit', mess([6]));
await add('untouched', m.addSources(m.EMPTY, [of(1)], of));
{
  const e = m.addSources(m.EMPTY, [of(1), of(2)], of);
  await add('a gap', { ...e, joined: false, clips: [e.clips[0], { ...e.clips[1], at: 8.5 }] });
}
{
  // Two layers, the second one starting in the middle of the first, quieter and faded.
  const e = m.addSources(m.EMPTY, [of(1), of(2)], of);
  await add('two layers', m.patchClips(m.moveClips(e, [e.clips[1].id], 1.25 - 7, of, 1), [e.clips[1].id], { gain: 0.7, fadeIn: 0.5 }));
}
// One channel beside two: becomes both sides. Nothing to compare the file with, but it plays like it's written.
const mixed = m.addSources(m.EMPTY, [of(7), of(1)], of);
cases.push({ name: 'one channel next to two', rate: 44100, channels: 2, bits: 24, float: false, exact: false, pieces: m.piecesOf(mixed, of, 44100).map((p) => ({ ...p, path: files[p.src].path })) });
ff('-f', 'lavfi', '-i', 'anoisesrc=d=3:a=0.4:r=96000', '-ac', '2', '-c:a', 'pcm_s24le', f('high.wav'));
writeFileSync(f('cases.json'), JSON.stringify(cases));

// swiftc only takes top-level code from a file called main.swift.
cpSync(join(here, 'edit.swift'), f('main.swift'));
execFileSync('xcrun', ['swiftc', '-O', '-suppress-warnings', '-o', f('test'), f('main.swift'), join(here, '../ios/EditMixer.swift'), join(here, '../ios/EditSpeed.swift')], { stdio: 'inherit', env: { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? '/Applications/Xcode.app/Contents/Developer' } });
try {
  execFileSync(f('test'), [dir], { stdio: 'inherit' });
} catch {
  process.exit(1);
}
