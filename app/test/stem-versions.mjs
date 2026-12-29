// Checks which version of a song a stem goes with (shared/stemVersions.ts), and who counts as part of a song (peopleOf).
// Run: node app/test/stem-versions.mjs
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'pocket-stem-versions-'));
const out = join(dir, 'out.mjs');
const entry = join(dir, 'in.ts');
writeFileSync(entry, `export * from ${JSON.stringify(join(root, 'shared/stemVersions.ts'))}; export { peopleOf, hasPerson } from ${JSON.stringify(join(root, 'shared/types.ts'))};`);
await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { versionNamed, versionOfStem, stemsAt, peopleOf, hasPerson } = await import(pathToFileURL(out));

let ok = 0, bad = 0;
const is = (what, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { bad++; console.log('✗', what, a, 'instead of', b); } };

const DAY = 86_400_000;
const v = (n, filename, day, label = null) => ({ id: `v${n}`, versionNumber: n, label, filename, createdAt: day * DAY });
// Its first version here is already number 3 in its name.
const chowa = { title: 'chowa', versions: [v(1, 'chowa_3.wav', 1), v(2, 'chowa_7.wav', 5), v(3, 'chowa_8.wav', 9)] };
const f = (filename, day, madeFor = null) => ({ id: `${filename}@${day}`, filename, createdAt: day * DAY, madeFor });
const of = (file, song = chowa) => versionOfStem(file, song)?.id;

is('the number in the name', versionNamed('chowa_7 drums.wav', chowa)?.id, 'v2');
is('v7 means the file called 7', versionNamed('chowa v7 drums.wav', chowa)?.id, 'v2');
is('v2 means the second one', versionNamed('chowa v2 drums.wav', chowa)?.id, 'v2');
is('a bare 2 means nothing', versionNamed('chowa_2 drums.wav', chowa), null);
is('no version in it', versionNamed('chowa drums.wav', chowa), null);
is('another song', versionNamed('mirror_7 drums.wav', chowa), null);

is('name beats date', of(f('chowa_3 drums.wav', 20)), 'v1');
is('what was said beats the name', of(f('chowa_3 drums.wav', 20, 'v3')), 'v3');
is('a version that was deleted', of(f('chowa_3 drums.wav', 20, 'gone')), 'v1');
is('by date', of(f('drums.wav', 6)), 'v2');
is('before all of them', of(f('drums.wav', 0)), 'v1');
is('two minutes before its version', of({ ...f('drums.wav', 9), createdAt: 9 * DAY - 120_000 }), 'v3');
is('ten minutes before it', of({ ...f('drums.wav', 9), createdAt: 9 * DAY - 600_000 }), 'v2');

const stems = [
  { stem: 'drums', files: [f('chowa_3 drums.wav', 1), f('chowa_8 drums.wav', 9)] },
  { stem: 'bass', files: [f('chowa_3 bass.wav', 1)] },
  { stem: 'vox', files: [f('vox.wav', 6), f('vox take 2.wav', 7)] },
];
const at = (id, song = chowa, list = stems) => stemsAt(song, id, list).list.map((s) => `${s.stem} ${s.from.id}${s.older ? ' older' : ''}`);
is('at the newest', at('v3'), ['drums v3', 'bass v1 older', 'vox v2 older']);
is('in the middle', at('v2'), ['drums v1 older', 'bass v1 older', 'vox v2']);
is('at the first', at('v1'), ['drums v1', 'bass v1']);
is('the newest file of two', stemsAt(chowa, 'v2', stems).list[2].file.filename, 'vox take 2.wav');
is('a version not in the list yet', at('new'), at('v3'));
const late = [{ stem: 'vox', files: [f('vox.wav', 6)] }];
is('none this early', at('v1', chowa, late), []);
is('where they start', stemsAt(chowa, 'v1', late).first.id, 'v2');
is('no stems', stemsAt(chowa, 'v1', []), { list: [], first: null });

is('everyone once', peopleOf({ producer: 'Kian, Jared', vocalist: 'jared, Mia', artist: 'KIAN' }), ['Kian', 'Jared', 'Mia']);
is('nobody', peopleOf({ producer: null }), []);
is('raps on it', hasPerson({ producer: 'Kian', vocalist: 'Jared' }, 'JARED'), true);
is('not on it', hasPerson({ producer: 'Kian', vocalist: 'Jared' }, 'Jar'), false);

console.log(bad ? `${bad} failed` : `✔ ${ok} checks passed`);
process.exit(bad ? 1 : 0);
