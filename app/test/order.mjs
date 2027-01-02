// Checks the library's order and moving songs in a collection (src/lib/libraryView.ts).
// Run: node app/test/order.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-order-')), 'out.mjs');
// The real byAdded, without the rest of the store it lives in.
const { readFileSync } = await import('node:fs');
const byAdded = /export const byAdded = .*;/.exec(readFileSync(join(root, 'app/src/stores/library.ts'), 'utf8'))[0].replace(/: Track/g, '');
const stubs = {
  '@/stores/library': `${byAdded} export const useLibrary = () => [];`,
  '@/stores/downloads': 'export const useDownloads = () => ({});',
  '@/lib/localLibrary': 'export const isLocalId = () => false;',
  '@/lib/storage': 'export const kv = { get: async () => null, set: async () => {} };',
};
await build({
  entryPoints: [join(root, 'app/src/lib/libraryView.ts')],
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: { '@shared': join(root, 'shared') },
  external: [],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^@\// }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: stubs[a.path] }));
    b.onResolve({ filter: /^(react|zustand)$/ }, (a) => ({ path: a.path, namespace: 'lib' }));
    b.onLoad({ filter: /.*/, namespace: 'lib' }, (a) => ({ contents: a.path === 'react' ? 'export const useMemo = (f) => f();' : 'export const create = (f) => { const s = f(() => {}); return Object.assign(() => s, { setState() {}, getState: () => s }); };' }));
  } }],
});
const { filterTracks, moveTo, nextSort, sortChoices, inCommon, longTime } = await import(pathToFileURL(out));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));

const t = (id, createdAt, updatedAt, versionAt = createdAt) => ({ id, title: id, createdAt, updatedAt, tagIds: [], currentVersion: { createdAt: versionAt } });
const songs = [t('old', 1, 99), t('new', 3, 3), t('mid', 2, 50, 60)];
const ids = (sort) => filterTracks(songs, { sort }).map((x) => x.id);
is('newest first ignores edits', ids('recent'), ['new', 'mid', 'old']);
is('oldest first', ids('oldest'), ['old', 'mid', 'new']);
is('latest version', ids('updated'), ['mid', 'new', 'old']);

// Column headers
const c = (id, status, bpm, key, durationMs, parentId = null) => ({ ...t(id, 1, 1), status, parentId, currentVersion: { createdAt: 1, bpm, key, durationMs } });
const cols = [c('a', 'done', 140, 'B minor', 300), c('b', 'idea', null, null, 100), c('c', 'mixing', 90, 'C major', null), c('d', 'idea', 120, 'C minor', 200, 'a')];
const by = (sort) => filterTracks(cols, { sort }).map((x) => x.id).join('');
is('name', [by('name'), by('nameDesc')], ['abcd', 'dcba']);
is('status, stems last both ways', [by('status'), by('statusDesc')], ['bcad', 'acbd']);
is('bpm, unknown last both ways', [by('bpm'), by('bpmDesc')], ['cdab', 'adcb']);
is('key, unknown last both ways', [by('key'), by('keyDesc')], ['cdab', 'adcb']);
is('time, unknown last both ways', [by('shortest'), by('longest')], ['bdac', 'adbc']);
is('clicks flip', [nextSort('bpm', 'recent'), nextSort('bpm', 'bpm'), nextSort('bpm', 'bpmDesc'), nextSort('bpm', 'keyDesc')], ['bpm', 'bpmDesc', 'recent', 'bpm']);
is('the date added goes up, down and off too', [nextSort('added', 'recent'), nextSort('added', 'oldest'), nextSort('added', 'added')], ['oldest', 'added', 'recent']);
is('picked by its column, newest first is the same order', ids('added'), ids('recent'));
is('a third click gives a collection its own order back', nextSort('bpm', 'bpmDesc', true), 'manual');
is('menus list a column sort only while it is on', [sortChoices('name').length, sortChoices('bpm').length, sortChoices('manual').length, sortChoices('added').length], [5, 6, 5, 5]);

// File types and producers
const p = (id, filename, producer) => ({ ...t(id, 1, 1), producer, currentVersion: { createdAt: 1, filename } });
const made = [p('a', 'x.MP3', 'Kian, Jared'), p('b', 'no ending', null), p('c', 'v1.2 mix.wav', 'jared'), p('d', 'y.flac'), p('e', 'z.wav', 'Jar')];
const find = (o) => filterTracks(made, { sort: 'name', ...o }).map((x) => x.id).join('');
is('file type, unknown last both ways', [find({ sort: 'type' }), find({ sort: 'typeDesc' })], ['daceb', 'ceadb']);
is('one producer, however it is written', [find({ person: 'Jared' }), find({ person: 'KIAN' }), find({ person: 'Ki' })], ['ac', 'a', '']);
is('by producer, nobody last both ways', [find({ sort: 'producer' }), find({ sort: 'producerDesc' })], ['ecabd', 'acebd']);
is('nobody filled in', [find({ person: '' }), find({ person: null })], ['bd', 'abcde']);
{
  const both = [{ ...p('x', 'x.wav', 'Kian'), vocalist: 'jared' }, { ...p('y', 'y.wav', null), artist: 'Jared' }, p('z', 'z.wav', 'Jared'), p('w', 'w.wav', 'Mia')];
  is('a person, whatever they did on it', filterTracks(both, { sort: 'name', person: 'Jared' }, {}).map((x) => x.id).join(''), 'xyz');
}
is('search finds producers too', find({ query: 'jared' }), 'ac');

const list = ['a', 'b', 'c', 'd'];
is('to the top', moveTo(list, 'd', 0), ['d', 'a', 'b', 'c']);
is('second from the top', moveTo(list, 'd', 1), ['a', 'd', 'b', 'c']);
is('to the bottom', moveTo(list, 'a', 3), ['b', 'c', 'd', 'a']);
is('past the end', moveTo(list, 'a', 99), ['b', 'c', 'd', 'a']);
is('same spot', moveTo(list, 'b', 1), list);
is('not in it', moveTo(list, 'x', 0), list);
is('untouched', list, ['a', 'b', 'c', 'd']);

const tagged = (id, tagIds, producer) => ({ ...p(id, 'x.wav', producer), tagIds });
const common = (list) => { const c = inCommon(list); return [c.producer, c.tagIds.join('')]; };
is('in common', [common([tagged('a', ['1', '2'], 'Mia'), tagged('b', ['2'], 'Mia')]), common([tagged('a', ['1'], 'Mia'), tagged('b', ['2'], 'Jo')]), common([tagged('a', ['1'], 'Mia')])], [['Mia', '2'], [null, ''], [null, '']]);
is('how long', [0, 20_000, 52 * 60_000, 64 * 60_000, 120 * 60_000].map(longTime), ['', 'Under a minute', '52 min', '1 h 4 min', '2 h']);

console.log(`order: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
