// Checks finding links in what's written (src/lib/links.ts). Run: node app/test/links.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const outfile = join(mkdtempSync(join(tmpdir(), 'pocket-links-')), 'links.mjs');
await build({
  entryPoints: [join(root, 'app/src/lib/links.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error', nodePaths: [join(root, 'app/node_modules')],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^\.\/storage$/ }, () => ({ path: 's', namespace: 's' }));
    b.onLoad({ filter: /.*/, namespace: 's' }, () => ({ contents: 'export const kv = { get: async () => null, set: async (k, v) => void (globalThis.kept = v) };' }));
  } }],
});
const l = await import(pathToFileURL(outfile));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const parts = (s) => l.partsOf(s).map((p) => p.text ?? `<${p.link}>`);

const yt = 'https://www.youtube.com/watch?v=BnzwjL4X5b8';
is('only a link', parts(yt), [`<${yt}>`]);
is('in a sentence', parts(`Drums from ${yt}, not cleared`), ['Drums from', `<${yt}>`, 'not cleared']);
is('in brackets', parts(`(see ${yt}).`), ['(see', `<${yt}>`, ').']);
is('brackets of its own', parts('https://en.wikipedia.org/wiki/Break_(music)'), ['<https://en.wikipedia.org/wiki/Break_(music)>']);
is('without https', parts('youtu.be/abc and www.splice.com/x'), ['<https://youtu.be/abc>', 'and', '<https://www.splice.com/x>']);
is('two', parts('https://a.com https://b.com/c?d=1&e=2'), ['<https://a.com>', '<https://b.com/c?d=1&e=2>']);
is('no links', parts('Amen break, 1969. me@www.x.com'), ['Amen break, 1969. me@www.x.com']);
is('not a page', parts('https:// and http://x'), ['https:// and http://x']);
is('sites', [yt, 'https://music.youtube.com/watch?v=1', 'https://youtu.be/1', 'https://open.spotify.com/track/1', 'https://on.soundcloud.com/1', 'https://notyoutube.com/1', 'https://youtube.com.evil.io/'].map(l.siteOf), ['youtube', 'youtube', 'youtube', 'spotify', 'soundcloud', null, null]);

const calls = [];
globalThis.fetch = async (u) => { calls.push(u); return { ok: !u.includes('private'), json: async () => ({ title: ' Amen, Brother ' }) }; };
await Promise.all([l.lookUpTitle(yt), l.lookUpTitle(yt), l.lookUpTitle('https://example.com/x'), l.lookUpTitle('https://youtu.be/private')]);
is('asked once, and only the sites that say', calls.length, 2);
is('kept', [l.useLinkTitles.getState()[yt], globalThis.kept[yt], l.useLinkTitles.getState()['https://youtu.be/private']], ['Amen, Brother', 'Amen, Brother', undefined]);
console.log(`links: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
