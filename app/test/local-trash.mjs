// Checks Recently deleted for songs kept only on this device (src/lib/localLibrary.ts), with storage in memory.
// Run: node app/test/local-trash.mjs
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-local-')), 'out.mjs');
const memory = `
const M = globalThis.__mem ??= { recs: new Map(), files: new Map() };
export const loadRecords = async (u) => [...M.recs.values()].map((r) => JSON.parse(r)).filter((r) => r.userId === u);
export const saveRecord = async (r) => void M.recs.set(r.id, JSON.stringify(r));
export const deleteRecord = async (id) => void M.recs.delete(id);
export const putAudio = async (n, s) => void M.files.set(n, s.bytes);
export const putImage = async (n, b) => void M.files.set(n, b);
export const urlOf = async (n) => { if (!M.files.has(n)) throw new Error('missing'); return 'mem:' + n; };
export const releaseUrl = () => {};
export const removeFile = async (n) => void M.files.delete(n);
export const readImage = async (n) => M.files.get(n);
export const readAudio = async (n, name, mime, size) => ({ name, mime, size, bytes: M.files.get(n), readChunk: async (a, b) => M.files.get(n).slice(a, b) });
`;
await build({
  entryPoints: [join(root, 'app/src/lib/localLibrary.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: { '@shared': join(root, 'shared') },
  plugins: [{ name: 'memory', setup(b) { b.onResolve({ filter: /\/localFiles$/ }, () => ({ path: 'm', namespace: 'm' })); b.onLoad({ filter: /.*/, namespace: 'm' }, () => ({ contents: memory })); } }],
});
let n = 0;
const open = async () => { const { local } = await import(`${pathToFileURL(out)}?${n++}`); await local.load('u'); return local; };
const mem = (globalThis.__mem = { recs: new Map(), files: new Map() });
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const src = (name, x = Math.random()) => { const bytes = new TextEncoder().encode(name + x); return { name, mime: 'audio/wav', size: bytes.length, bytes, readChunk: async (a, b) => bytes.slice(a, b) }; };
const names = (l) => l.tracks().map((t) => t.title + (t.parentId ? '*' : '')).sort();
const wait = () => new Promise((r) => setTimeout(r, 3));

let l = await open();
const { track: song } = await l.add(src('chowa.wav'), null);
await l.add(src('chowa drums.wav'), null);
await l.add(src('chowa bass.wav'), null);
await l.add(src('hold.wav'), null);
await l.setCover(song.id, new Uint8Array([1]), 'image/png');
const before = JSON.stringify(l.tracks());
is('start', names(l), ['bass*', 'chowa', 'drums*', 'hold']);

await l.remove(song.id);
is('song and stems gone', names(l), ['hold']);
is('one entry', l.trash().map((t) => [t.title, t.kind, t.stemCount, !!t.coverUrl]), [['chowa', 'track', 2, true]]);
is('files kept', mem.files.size, 5);
l = await open();
is('after a restart', [names(l), l.trash().length], [['hold'], 1]);
is('restored', (await l.restore(song.id)).id, song.id);
is('as it was', JSON.parse(before).map((t) => t.id + t.title + t.parentId).sort(), l.tracks().map((t) => t.id + t.title + t.parentId).sort());
is('plays again', l.tracks().every((t) => t.currentVersion.url.startsWith('mem:')), true);
is('list empty', l.trash(), []);
l = await open();
is('restored after a restart too', names(l), ['bass*', 'chowa', 'drums*', 'hold']);

// A stem of its own, whose song goes later.
const drums = l.tracks().find((t) => t.title === 'drums');
await l.remove(drums.id);
await wait();
await l.remove(song.id);
is('two entries', l.trash().map((t) => t.title).sort(), ['chowa', 'drums']);
is('orphan stem named by its file', (({ title, parentId }) => [title, parentId])(await l.restore(drums.id)), ['chowa drums', null]);
await l.restore(song.id);
is('song without that stem', l.tracks().filter((t) => t.parentId === song.id).map((t) => t.title), ['bass']);

// Versions.
const { track: v2 } = await l.add(src('hold.wav'), null);
await wait();
await l.add(src('hold.wav'), null);
const vs = await l.versions(v2.id);
const note = await l.addNote({ trackId: v2.id, versionId: vs[0].id, atMs: 1, body: 'x' });
await l.deleteVersion(v2.id, vs[0].id);
is('its note went along', (await l.notes(v2.id)).length, 0);
is('version gone', [(await l.track(v2.id)).versionCount, (await l.track(v2.id)).currentVersion.versionNumber], [2, 2]);
is('version listed', l.trash().map((t) => [t.kind, t.versionNumber, t.title]), [['version', 3, 'hold']]);
await l.restore(vs[0].id);
is('version back, current again, note too', [(await l.track(v2.id)).currentVersion.id === vs[0].id, (await l.notes(v2.id))[0].versionId === vs[0].id, note.id === (await l.notes(v2.id))[0].id], [true, true, true]);
await l.deleteVersion(v2.id, vs[0].id);
await wait();
await l.add(src('hold.wav'), null);
await l.restore(vs[0].id);
is('number taken: counted by date', (await l.versions(v2.id)).map((v) => v.versionNumber), [4, 3, 2, 1]);
is('newer one stays current', (await l.track(v2.id)).currentVersion.versionNumber, 4);

// Moving to the cloud keeps deleted versions here.
await l.deleteVersion(v2.id, vs[0].id);
await l.movedAway(v2.id);
is('moved: deleted version still listed', [names(l).includes('hold'), l.trash().map((t) => t.title)], [false, ['hold']]);

// For good.
await l.remove(song.id);
await l.purge({ id: song.id });
is('one for good', l.trash().map((t) => t.title), ['hold']);
await l.purge('all');
is('all for good', [l.trash(), mem.files.size, mem.recs.size], [[], 1, 1]);
const last = l.tracks()[0];
await l.remove(last.id);
const rec = JSON.parse(mem.recs.get(last.id));
mem.recs.set(last.id, JSON.stringify({ ...rec, deletedAt: Date.now() - 31 * 86400_000 }));
l = await open();
await wait();
is('gone after 30 days', [l.trash(), mem.files.size, mem.recs.size], [[], 0, 0]);

// A version filed wrong: out as a stem, back in, and out as its own song.
const { track: mix } = await l.add(src('mirror.wav'), null);
await l.add(src('mirror (Master).wav'), null);
const master = (await l.versions(mix.id))[0];
await l.addNote({ trackId: mix.id, versionId: master.id, atMs: 1000, body: 'too loud' });
const { from, made } = await l.split(mix.id, master.id, 'stem');
is('split: the song keeps the rest', [from.id, from.versionCount, from.currentVersion.id !== master.id], [mix.id, 1, true]);
is('split: a stem of it, with its note', [made.parentId, made.currentVersion.id, (await l.notes(made.id)).length, (await l.notes(mix.id)).length], [mix.id, master.id, 1, 0]);
is('split: never the only version', await l.split(mix.id, from.currentVersion.id, 'song').catch((e) => e.code), 'only_version');
await l.update(mix.id, { notesText: 'words', notesStyle: 'list' });
is('switching shows the points, and keeps the text', [(await l.track(mix.id)).notesText, (await l.track(mix.id)).notesBullets], ['words', '']);
await l.update(made.id, { notesBullets: '- louder' });
const whole = await l.merge(made.id, mix.id);
is('merged: text and points stay apart', [whole.notesText, whole.notesBullets], ['words', '- louder']);
is('stem back as a version', [whole.versionCount, (await l.notes(mix.id)).length, l.tracks().length], [2, 1, 1]);
const { made: own } = await l.split(mix.id, master.id, 'song');
is('split: its own song', [own.parentId, l.tracks().length], [null, 2]);
const dated = (await l.track(mix.id)).updatedAt;
is('tags leave its dates alone', (await l.update(mix.id, { tagIds: ['x'], title: 'mirror two' })).updatedAt, dated);

console.log(`device-only trash: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
