// Checks the zips Pocket makes (shared/zip.ts) with the computer's own unzip. Run: node app/test/zip.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32 as real } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-zip-'));
await build({ entryPoints: [join(root, 'shared/zip.ts')], bundle: true, format: 'esm', outfile: join(dir, 'zip.mjs'), logLevel: 'error' });
const { crc32, ZipWriter, safeName, namer, extOf } = await import(pathToFileURL(join(dir, 'zip.mjs')));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));

for (const n of [0, 1, 7, 8, 9, 1000, 65537]) {
  const b = Uint8Array.from({ length: n }, () => Math.random() * 256);
  is(`checksum of ${n}`, crc32(b), real(b));
  is(`checksum of ${n} in two goes`, crc32(b.subarray(n >> 2), crc32(b.subarray(0, n >> 2))), real(b));
}

const files = [['Song.wav', 'hello'], ['Stems/Bäss 🎹.wav', 'x'.repeat(5000)], ['Stems/empty.txt', '']].map(([name, text]) => [name, new TextEncoder().encode(text)]);
const z = new ZipWriter();
const date = new Date(2026, 11, 29, 13, 30, 10).getTime();
const parts = files.flatMap(([name, b]) => [z.file(name, b.length, crc32(b), date), b]);
const path = join(dir, 'a.zip');
writeFileSync(path, Buffer.concat([...parts, z.end()]));
is('unzip finds nothing wrong', /No errors detected/.test(execFileSync('unzip', ['-t', path]).toString()), true);
const py = `
import zipfile,sys,json
z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[i.filename,i.file_size,list(i.date_time),z.testzip()] for i in z.infolist()]))`;
const read = (p) => JSON.parse(execFileSync('python3', ['-I', '-c', py, p]).toString());
is('names, sizes, dates', read(path), files.map(([n, b]) => [n, b.length, [2026, 12, 29, 13, 30, 10], null]));

// Over 4 GB: only the records are made, with the sizes a huge zip would have; the holes in the file cost nothing.
const { openSync, writeSync, closeSync } = await import('node:fs');
const huge = new ZipWriter();
const five = 5 * 1024 ** 3;
const fd = openSync(join(dir, 'b.zip'), 'w');
let at = 0;
const put = (b) => { writeSync(fd, b, 0, b.length, at); at += b.length; };
put(huge.file('huge.wav', five, 0, date));
at += five;
const small = new TextEncoder().encode('after');
put(huge.file('after.txt', small.length, crc32(small), date));
put(small);
put(huge.end());
closeSync(fd);
const far = `
import zipfile,sys,json
z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[i.filename,i.file_size] for i in z.infolist()]+[z.read('after.txt').decode()]))`;
is('over 4 GB', JSON.parse(execFileSync('python3', ['-I', '-c', far, join(dir, 'b.zip')]).toString()), [['huge.wav', five], ['after.txt', 5], 'after']);

is('names', ['a/b:c?', '  ..  ', 'CON', 'con.wav', 'Song. ', 'ok', ''].map((n) => safeName(n)), ['a_b_c_', 'Untitled', '_CON', '_con.wav', 'Song', 'ok', 'Untitled']);
const next = namer(['Old']);
is('never twice', [next('Song', '.wav'), next('song', '.wav'), next('Song', '.mp3'), next('old')], ['Song.wav', 'song (2).wav', 'Song.mp3', 'old (2)']);
is('endings', ['a.WAV', 'a', 'x.y.flac'].map(extOf), ['.wav', '', '.flac']);
void readFileSync;
rmSync(dir, { recursive: true });
console.log(`zip: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
