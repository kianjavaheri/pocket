// Checks what a backup copies, and that it never takes anything away (src/lib/backupRun.ts). Run: node app/test/backup.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const outfile = join(mkdtempSync(join(tmpdir(), 'pocket-backup-')), 'b.mjs');
await build({ entryPoints: [join(root, 'app/src/lib/backupRun.ts')], bundle: true, format: 'esm', outfile, logLevel: 'error', alias: { '@shared': join(root, 'shared') } });
const { runBackup, INDEX } = await import(pathToFileURL(outfile));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
console.warn = () => {};

const files = new Map();
let room = Infinity;
const disk = {
  list: async () => new Map([...files].map(([k, b]) => [k, b.length])),
  readText: async (p) => (files.has(p) ? new TextDecoder().decode(files.get(p)) : null),
  write: async (p, b) => { if ((room -= b.length) < 0) throw Object.assign(new Error('full'), { disk: true }); files.set(p, b); },
};
const audio = () => [...files.keys()].filter((k) => k.startsWith('Songs/')).sort();
const ver = (id, filename, sizeBytes, versionNumber = 1) => ({ id, filename, sizeBytes, versionNumber, createdAt: 1, bpm: 140, key: null, lufs: null });
const lib = {
  s1: { song: { id: 's1', title: 'Moon', tagIds: ['t1'], notesText: 'hi' }, versions: [ver('a1', 'moon.wav', 10), ver('a2', 'moon_2.wav', 11, 2)], stems: [{ stem: { id: 'x', title: 'bass' }, files: [ver('b1', 'moon bass.wav', 5)] }], notes: [{ atMs: 1500, body: 'louder', kind: 'todo', doneAt: null, versionId: 'a2', authorName: null }] },
  s2: { song: { id: 's2', title: 'moon', tagIds: [] }, versions: [ver('c1', 'moon.wav', 7)], stems: [], notes: [] },
  s3: { song: { id: 's3', title: 'A/B: test?', tagIds: [] }, versions: [ver('d1', 'x.mp3', 3), ver('d2', 'X.mp3', 4, 2)], stems: [], notes: [] },
};
let asked = [], broken = null;
const from = () => ({ songs: Object.values(lib).map((x) => x.song), tags: [{ id: 't1', name: 'Jazz', color: '#fff' }], collections: [], load: async (s) => lib[s.id] ?? null, bytes: async (_t, v) => { asked.push(v.id); if (v.id === broken) return new Uint8Array(1); return new Uint8Array(v.sizeBytes).fill(v.id.charCodeAt(0)); } });
const run = (today = '2026-12-29', stopped = () => false) => { asked = []; return runBackup(disk, from(), { today, onProgress() {}, stopped }); };

is('first', await run(), { added: 6, failed: [] });
const all = ['Songs/A_B_ test_/X (2).mp3', 'Songs/A_B_ test_/x.mp3', 'Songs/Moon/Stems/moon bass.wav', 'Songs/Moon/moon.wav', 'Songs/Moon/moon_2.wav', 'Songs/moon (2)/moon.wav'];
is('everything has its place', audio(), all);
const book = JSON.parse(new TextDecoder().decode(files.get('Library/2026-12-29.json')));
is('notes, tags and files', [book.songs[0].tags, book.songs[0].notesText, book.songs[0].notes[0], book.songs[0].versions[1].file], [['Jazz'], 'hi', { atSeconds: 1.5, text: 'louder', kind: 'todo', done: false, version: 2 }, 'Songs/Moon/moon_2.wav']);
is('again: nothing to copy', [await run(), asked], [{ added: 0, failed: [] }, []]);

lib.s1.song.title = 'Moonlight';
lib.s1.versions.push(ver('a3', 'moonlight.wav', 12, 3));
await run('2026-12-30');
is('renamed: only what’s new, in its own folder', [asked, files.has('Songs/Moon/moonlight.wav')], [['a3'], true]);
is('a list for each day', [...files.keys()].filter((k) => k.startsWith('Library/')).length, 2);

const gone = lib.s2;
delete lib.s2;
await run();
is('deleted in Pocket: still here', files.has('Songs/moon (2)/moon.wav'), true);
lib.s2 = gone;

files.delete('Songs/Moon/moon.wav');
files.set('Songs/Moon/moon_2.wav', new Uint8Array(3));
await run();
is('missing or cut short: copied again', [asked, files.has('Songs/Moon/moon.wav'), files.get('Songs/Moon/moon_2 (2).wav')?.length], [['a1', 'a2'], true, 11]);
is('never over something', files.get('Songs/Moon/moon_2.wav').length, 3);

files.delete(INDEX);
lib.s1.song.title = 'Moon';
await run();
is('its list lost: the files are recognized (two songs with one name: copied again, not guessed)', asked.filter((x) => x !== 'a2' && x !== 'd2'), ['c1']);

const before = audio().length;
lib.s4 = { song: { id: 's4', title: 'New', tagIds: [] }, versions: [ver('e1', 'new.wav', 9)], stems: [], notes: [] };
broken = 'e1';
files.delete('Library/2026-12-31.json');
is('half a download', await run('2026-12-31'), { added: 0, failed: ['New'] });
is('isn’t kept, and there’s no list without it', [audio().length, files.has('Library/2026-12-31.json')], [before, false]);
broken = null;
room = 5;
let why = '';
await run().catch((e) => (why = e.message));
is('a full drive stops it', why, 'full');
room = Infinity;
is('then it goes on', await run(), { added: 1, failed: [] });
lib.s5 = { song: { id: 's5', title: 'Later', tagIds: [] }, versions: [ver('f1', 'l.wav', 2)], stems: [], notes: [] };
await run('2026-12-29', () => true);
is('stopped', asked, []);
console.log(`backup: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
