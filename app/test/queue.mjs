// The queue: what plays after what, shuffled, repeated, added to and dragged around (src/stores/queue.ts), and the
// player that goes through it (src/stores/player.ts) on a pretend engine.
// Run: node app/test/queue.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-queue-')), 'out.mjs');
const T = (globalThis.T = { on: null });
const stubs = {
  'react-native': "export const Platform = { OS: 'web' };",
  '@/lib/storage': 'export const kv = { get: async () => null, set: async () => {} };',
  '@/lib/api': 'export const api = { versions: async () => [] };',
  '@/lib/engine': `export const engine = { load: async (s, at) => { await new Promise((r) => setTimeout(r, 15)); T.on = s.id; T.loads = (T.loads ?? 0) + 1; return 100; }, play() {}, pause() {}, seek() {}, status: async () => ({ position: 0, playing: true }), localFile: () => null,
    prepare: async (s) => { T.ahead = s.id; }, unlock() {}, stop() { T.on = null; }, setLoop() {}, setVolume() {}, setSpeed() {}, setNowPlaying() {}, onEnded(f) { T.end = f; }, onState() {}, onRemote() {} };`,
  '@/lib/backfill': 'export const backfillAnalysis = async () => null;',
  '@/lib/fileBars': 'export const fillBars = async () => null;',
  '@/lib/history': 'export const markPlayed = () => {};',
  '@/lib/measure': 'export const patchFrom = () => null;',
  './downloads': 'export const setInUse = () => {}; export const useDownloads = { getState: () => ({ olderCopy: () => null, localUri: () => null }) };',
  './ui': 'export const ui = { toast() {} };',
  './library': `import { create } from 'zustand'; const v = (id) => ({ id: id + '-v', filename: id + '.wav', durationMs: 100000, peaks: [], analyzed: true, url: 'https://x/' + id });
    export const useLibrary = create(() => ({ tracks: 'abcdefghxyz'.split('').map((id) => ({ id, title: id, currentVersion: v(id) })), stems: [], ensureFresh: async () => {} }));
    export const findTrack = (s, id) => s.tracks.find((x) => x.id === id); export const trackById = (id) => findTrack(useLibrary.getState(), id);`,
};
await build({
  stdin: { contents: "export * from '@/stores/queue'; export { usePlayer } from '@/stores/player'; export { useLibrary } from './library';", resolveDir: join(root, 'app/src/stores') },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: { '@shared': join(root, 'shared') },
  nodePaths: [join(root, 'app/node_modules')],
  banner: { js: `import { createRequire as cr } from 'node:module'; const require = cr(${JSON.stringify(join(root, 'app/package.json'))});` },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => (a.path in stubs ? { path: a.path, namespace: 's' } : a.path.startsWith('@/') ? { path: join(root, 'app/src', `${a.path.slice(2)}.ts`) } : undefined));
    b.onLoad({ filter: /.*/, namespace: 's' }, (a) => ({ contents: stubs[a.path], resolveDir: join(root, 'app') }));
  } }],
});
const Q = await import(pathToFileURL(out));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const ok = (what, yes) => is(what, !!yes, true);

// Written as "ab[c]+x+yde": c is on, x and y were added.
const show = ({ queue, index }) => queue.map((q, i) => { const s = (q.added && i !== index ? '+' : '') + q.trackId; return i === index ? `[${s}]` : s; }).join('');
const items = (s) => [...s].map((trackId) => ({ trackId, version: {} }));
const none = { queue: [], index: 0 };
const list = (s, at = 0) => Q.begin(items(s), at, false, none);
const next = (l, repeat = 'off') => Q.coming(l, repeat).map((i) => l.queue[i].trackId).join('');
const sorted = (s) => [...s].sort().join('');

let l = list('abcde', 1);
is('a list from its second song', [show(l), next(l), next(l, 'all')], ['a[b]cde', 'cde', 'cdea']);
l = Q.add(Q.add(l, items('x')), items('yz'));
is('added songs line up behind the one that is on', show(l), 'a[b]+x+y+zcde');
is('and play once', [next(l, 'all'), Q.waiting(l)], ['xyzcdea', 3]);
is('skipping ahead in the list keeps what waits', show(Q.jump(l, 6)), 'abc[d]+x+y+ze');
is('or in the queue', show(Q.jump(l, 3)), 'ab[y]+x+zcde');
let p = Q.jump(l, 2);
is('on to the first', show(p), 'ab[x]+y+zcde');
p = Q.jump(Q.jump(Q.jump(p, 3), 4), 5);
is('then the list goes on', show(p), 'ab+x+y+z[c]de');
is('played ones do not come round again', next(p, 'all'), 'deab');
p = Q.jump(Q.jump(p, 7), 0);
is('from the top without them', show(p), '[a]bcde');
is('back, with songs waiting: the one that was on waits too', [show(Q.stepBack(l)), Q.waiting(Q.stepBack(l))], ['[a]+b+x+y+zcde', 4]);
is('back without', show(Q.stepBack(list('abc', 2))), 'a[b]c');

// Dragging
is('down in the list', show(Q.move(list('abcde'), 'off', 0, 2)), '[a]cdbe');
is('up in the list', show(Q.move(list('abcde'), 'off', 3, 0)), '[a]ebcd');
is('into the queue', [show(Q.move(l, 'off', 4, 1)), Q.waiting(Q.move(l, 'off', 4, 1))], ['a[b]+x+d+y+zce', 4]);
is('right behind the queue it stays in the list', show(Q.move(l, 'off', 4, 3)), 'a[b]+x+y+zdce');
is('within the queue', show(Q.move(l, 'off', 0, 2)), 'a[b]+y+z+xcde');
is('the last of the queue stays in it', Q.waiting(Q.move(l, 'off', 1, 2)), 3);
is('one of the list goes back down', show(Q.move(Q.move(l, 'off', 4, 1), 'off', 1, 4)), 'a[b]+x+y+zcde');
is('where the list starts over', next(Q.move(list('abcd', 2), 'all', 2, 1), 'all'), 'dba');
is('over the end', next(Q.move(list('abcd', 2), 'all', 0, 1), 'all'), 'adb');
is('nowhere', show(Q.move(list('abc'), 'off', 1, 9)), '[a]bc');
{
  // Added by hand and dragged down among the list's songs: it isn't lost with another order.
  const down = Q.move(Q.add(list('abcde', 1), items('x')), 'off', 0, 2);
  is('dragged down there', show(down), 'a[b]cd+xe');
  ok('kept when shuffled', /^\[b\]\+x/.test(show(Q.shuffled(down))), show(Q.shuffled(down)));
  is('kept with the list in order', sorted(show(Q.unshuffled(Q.shuffled(down))).replace(/\W/g, '')), 'abcdex');
  is('kept with another list', sorted(show(Q.begin(items('fgh'), 0, false, down)).replace(/\W/g, '')), 'fghx');
  is('kept going round', sorted(show(Q.jump(down, 0)).replace(/\W/g, '')), 'abcdex');
}

// Taking out
is('taken out', show(Q.without(l, [2, 5])), 'a[b]+y+zde');
is('before it too, never the one that is on', show(Q.without(list('abcd', 2), [0, 2, 3])), 'b[c]');

// Shuffle
for (let i = 0; i < 40; i++) {
  const s = Q.shuffled(l);
  if (!/^\[b\]\+x\+y\+z/.test(show(s)) || sorted(show(s).replace(/\W/g, '')) !== 'abcdexyz') { is('shuffled keeps what waits', show(s), '[b]+x+y+z…'); break; }
  if (show(Q.unshuffled(s)) !== show(l)) { is('and back in order', show(Q.unshuffled(s)), show(l)); break; }
  const on = Q.jump(s, 1);
  const again = Q.shuffled(on);
  if (!/^b\[x\]\+y\+z/.test(show(again)) || again.queue.length !== 8) { is('with an added one on', show(again), 'b[x]+y+z…'); break; }
  if (show(Q.unshuffled(again)) !== 'ab[x]+y+zcde') { is('back in order from an added one', show(Q.unshuffled(again)), 'ab[x]+y+zcde'); break; }
  const re = Q.reshuffled(s);
  if (!/^\[b\]\+x\+y\+z/.test(show(re)) || re.queue.length !== 8) { is('reshuffled', show(re), '…'); break; }
}
pass++;
const many = list([...'abcdefgh'].join(''));
ok('it does shuffle', new Set(Array.from({ length: 30 }, () => show(Q.shuffled(many)))).size > 15);
ok('any song can be first', new Set(Array.from({ length: 80 }, () => { const s = Q.begin(items('abcd'), undefined, true, none); return s.queue[0].trackId; })).size === 4);
is('starting another list keeps what waits', show(Q.begin(items('fgh'), 1, false, l)), 'f[g]+x+y+zh');
is('and those are not from the new list', Q.coming(Q.jump(Q.begin(items('fgh'), 1, false, Q.move(l, 'off', 3, 0)), 2), 'all').length, 6);
is('kept by an older Pocket', show(Q.complete({ queue: items('abc'), index: 1 }, false)), 'a[b]c');
ok('and shuffled there', /^\[b\]/.test(show(Q.complete({ queue: items('abc'), index: 1 }, true))));
is('only added songs: they are the list', [next({ queue: Q.add(none, items('xy')).queue, index: 1 }, 'all'), show(Q.again(Q.add(none, items('xy')).queue, false))], ['x', '[x]+y']);

// ---------------------------------------------------------------- the player
const { usePlayer, useLibrary } = Q;
const s = () => usePlayer.getState();
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const ends = async () => (T.end(), await wait());
await s().addToQueue(['x', 'y']);
is('nothing on: ready, not playing', [show(s()), s().playing, T.on, s().upNext], ['[x]+y', false, null, 1]);
s().toggle();
await wait();
is('play', [T.on, s().playing, T.ahead], ['x-v', true, 'y-v']);
void s().playTracks([...'abcd'], 1, '/');
await wait();
is('a list started over it: y still waits', [show(s()), T.on, T.ahead], ['a[b]+ycd', 'b-v', 'y-v']);
s().addToQueue(['a']);
is('added while playing', show(s()), 'a[b]+y+acd');
await ends();
is('ends: the first that waits', [T.on, show(s())], ['y-v', 'ab[y]+acd']);
await ends();
await ends();
is('then the list goes on', [T.on, show(s())], ['c-v', 'ab+y+a[c]d']);
const before = T.loads;
s().next();
s().addToQueue(['z']); // while d is loading
s().toggleShuffle();
await wait();
is('changes while a song loads are kept', [T.on, s().queue[s().index + 1].trackId, s().shuffle, T.loads - before], ['d-v', 'z', true, 1]);
ok('shuffled: all of the list is ahead again', s().queue.slice(s().index + 2).length === 3);
const plan = s().queue.slice(s().index + 1).map((q) => `${q.trackId}-v`);
const heard = [];
for (let i = 0; i < 4; i++) await ends(), heard.push(T.on);
is('it plays exactly what the queue says', heard, plan);
await ends();
is('the end', [s().playing, s().upNext, show(s()).at(-1)], [false, null, ']']);
s().addToQueue(['h']);
s().toggle();
await wait();
is('added after the end: play goes on with that', T.on, 'h-v');
await ends();
s().toggle();
await wait();
ok('play again: from the top of a new order', s().playing && s().index === 0 && s().queue.length === 4);
s().toggleShuffle();
is('in order again', s().queue.map((q) => q.trackId).join(''), 'abcd');
s().setRepeat('all');
void s().playTracks([...'abc'], 2);
await wait();
is('repeat the list: what comes round', [s().upNext, T.ahead], [0, 'a-v']);
await ends();
is('round', [T.on, show(s())], ['a-v', '[a]bc']);
void s().playTracks(['e']);
await wait();
const n = T.loads;
await ends();
is('one song, repeated', [T.on, s().playing, T.loads], ['e-v', true, n]);
s().setRepeat('off');
void s().playTracks([...'abcdef']);
await wait();
s().playQueued(3, 'b');
s().moveQueued(0, 2, 'zz');
s().removeQueued([1], ['c']);
is('a command for a queue that has moved on does nothing', show(s()), '[a]bcdef');
s().playQueued(3, 'd');
await wait();
is('a song further down', [T.on, show(s())], ['d-v', 'abc[d]ef']);
s().previous(true);
await wait();
is('back', show(s()), 'ab[c]def');
s().addToQueue(['x']);
useLibrary.setState((l) => ({ tracks: l.tracks.filter((t) => t.id !== 'x' && t.id !== 'a') }));
is('deleted songs leave it', show(s()), 'b[c]def');
s().toggleStayOnTrack();
await ends();
is('stay on this song', [s().playing, show(s())], [false, 'b[c]def']);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
