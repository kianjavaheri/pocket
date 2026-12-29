// Checks for offline edits (src/lib/outbox.ts, mergeText.ts) against a small pretend server.
// Run: node app/test/outbox.mjs
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-outbox-')), 'out.mjs');
await build({
  stdin: { contents: `export * from './src/lib/outbox'; export * from './src/lib/mergeText'; export { ApiError } from './src/lib/apiError';`, resolveDir: join(root, 'app') },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  alias: { '@shared': join(root, 'shared') },
  nodePaths: [join(root, 'app/node_modules')],
  banner: { js: `import { createRequire as cr } from 'node:module'; const require = cr(${JSON.stringify(join(root, 'app/package.json'))});` },
});

let pass = 0, fail = 0;
const is = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const store = new Map();
const kv = { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), set: async (k, v) => void store.set(k, JSON.stringify(v)), remove: async (k) => void store.delete(k) };
let n = 0;
const load = async () => import(`${pathToFileURL(out)}?${n++}`);

const srv = { online: true, broken: 0, log: [], delay: 0, loseAnswer: false, tracks: {}, notes: {}, versions: {}, tags: ['a', 'b', 'c'] };
const mk = (id, x = {}) => (srv.tracks[id] = { id, title: id, notesText: '', notesBullets: '', notesStyle: 'text', tagIds: [], status: 'idea', statusAuto: true, versionCount: 1, artist: null, album: null, genre: null, year: null, currentVersion: { id: `${id}-v1`, bpm: 100, key: null, bpmManual: false, keyManual: false }, ...x });
let ApiErr;
async function send(method, path, body) {
  await sleep(srv.delay);
  if (!srv.online) throw new ApiErr(0, 'offline', 'offline');
  srv.log.push(`${method} ${path}`);
  if (srv.broken > 0) { srv.broken--; throw new ApiErr(503, 'x', 'x'); }
  const answer = (v) => { if (srv.loseAnswer) { srv.loseAnswer = false; throw new ApiErr(0, 'offline', 'lost'); } return structuredClone(v); };
  const no = () => { throw new ApiErr(404, 'not_found', 'gone'); };
  let m;
  if (path === '/api/library') return answer({ tags: srv.tags.map((id) => ({ id })) });
  if ((m = path.match(/^\/api\/tracks\/([^/]+)$/))) {
    const t = srv.tracks[m[1]] ?? no();
    if (method === 'PATCH') {
      if (body.title === 'refused') throw new ApiErr(400, 'bad', 'No.');
      if (body.tagIds?.some((x) => !srv.tags.includes(x))) throw new ApiErr(400, 'bad_tags', 'Unknown tag.');
      const { status, ...rest } = body;
      Object.assign(t, rest, status && status !== 'auto' ? { status, statusAuto: false } : {});
    }
    return answer(t);
  }
  if ((m = path.match(/^\/api\/tracks\/([^/]+)\/versions\/(.+)$/))) { const v = srv.tracks[m[1]].currentVersion; Object.assign(v, body, { bpmManual: body.bpm != null }); return answer(v); }
  if (method === 'POST') { srv.notes[body.id] ??= { ...body, doneAt: null }; return answer(srv.notes[body.id]); }
  m = path.match(/^\/api\/notes\/(.+)$/);
  if (method === 'DELETE') { delete srv.notes[m[1]]; return answer(undefined); }
  const note = srv.notes[m[1]] ?? no();
  const { done, ...rest } = body;
  Object.assign(note, rest, done === undefined ? {} : { doneAt: done ? 1 : null });
  return answer(note);
}
const toasts = [];
/** The app starting up for this person. */
async function start(user = 'u') {
  const m = await load();
  ApiErr = m.ApiError;
  m.outbox.connect({ send, store: kv, toast: (t) => toasts.push(t) });
  await m.outbox.load(user);
  return m;
}
const back = async (m, ms = 60) => { srv.online = true; m.outbox.flush(); await sleep(ms); };

// ---- merging
let m = await start();
const { mergeText: mt } = m;
is('merge: only mine', mt('a', 'a\nb', 'a'), 'a\nb');
is('merge: only theirs', mt('a', 'a', 'a\nc'), 'a\nc');
is('merge: both add at the end', mt('a', 'a\nmine', 'a\ntheirs'), 'a\ntheirs\nmine');
is('merge: different lines', mt('1\n2\n3\n4', '1x\n2\n3\n4', '1\n2\n3\n4y'), '1x\n2\n3\n4y');
is('merge: different lines, other way', mt('1\n2\n3\n4', '1\n2\n3\n4y', '1x\n2\n3\n4'), '1x\n2\n3\n4y');
is('merge: same line keeps both', mt('1\n2\n3', '1\nmine\n3', '1\ntheirs\n3'), '1\ntheirs\nmine\n3');
is('merge: my delete, their add', mt('1\n2\n3', '2\n3', '1\n2\n3\n4'), '2\n3\n4');
is('merge: from nothing', mt('', 'mine', 'theirs'), 'theirs\nmine');
is('merge: I cleared it, they added', mt('1\n2', '', '1\n2\n3').includes('3'), true);

// ---- online
const t = m.outbox.track(structuredClone(mk('s1', { notesText: 'one', notesBullets: '- a' })));
is('online: shown as is', t.notesText, 'one');
is('online: saved', (await m.outbox.updateTrack('s1', { title: 'New' })).title, 'New');
is('online: no extra requests', srv.log, ['PATCH /api/tracks/s1']);
is('online: refusal reaches the caller', await m.outbox.updateTrack('s1', { title: 'refused' }).catch((e) => e.message), 'No.');
is('online: refusal undone', m.outbox.track(structuredClone(srv.tracks.s1)).title, 'New');
const note = await m.outbox.addNote({ trackId: 's1', versionId: null, atMs: 5, body: 'kick too loud', kind: 'todo' });
is('online: note saved once', [note.kind, Object.keys(srv.notes).length], ['todo', 1]);
await sleep(5);
is('online: nothing left behind', [store.has('pocket.outbox.u'), toasts], [false, []]);

// ---- edits that overtake each other
srv.delay = 15;
const typed = ['one\nt', 'one\ntw', 'one\ntwo'].map((notesText) => m.outbox.updateTrack('s1', { notesText }));
await Promise.all(typed);
srv.delay = 0;
is('typing: last one wins', srv.tracks.s1.notesText, 'one\ntwo');

// ---- offline
srv.online = false;
const off = await m.outbox.updateTrack('s1', { notesText: 'one\ntwo\nmine', notesBullets: '- a\n- mine', notesStyle: 'list', tagIds: ['a'], status: 'done' });
is('offline: shown', [off.notesText, off.notesBullets, off.notesStyle, off.tagIds, off.status, off.statusAuto], ['one\ntwo\nmine', '- a\n- mine', 'list', ['a'], 'done', false]);
await m.outbox.updateTrack('s1', { artist: 'Me', producer: 'Kian, Jared' });
is('offline: told once', toasts.length, 1);
is('offline: one edit per song', m.useOutbox.getState().waiting, 1);
const n2 = await m.outbox.addNote({ trackId: 's1', versionId: null, atMs: 9, body: 'love this' });
is('offline: ticked off', (await m.outbox.updateNote(n2.id, { done: true })).doneAt > 0, true);
await m.outbox.updateNote(note.id, { body: 'kick fine' });
is('offline: bpm', (await m.outbox.updateVersion('s1', 's1-v1', { bpm: 140 })).bpm, 140);
const named = await m.outbox.updateVersion('s1', 's1-v1', { label: 'final', name: 'Radio edit' });
is('offline: a version renamed', [named.label, named.name, named.bpm], ['final', 'Radio edit', 140]);
is('offline: list of notes', m.outbox.notes('s1', [structuredClone(srv.notes[note.id])]).map((x) => x.body), ['kick fine', 'love this']);
is('offline: to-dos', m.outbox.shownTodos([note]).map((x) => x.body), ['kick fine']);
is('offline: shown on a fresh library', m.outbox.track(structuredClone(srv.tracks.s1)).currentVersion.bpm, 140);

// ---- restart while offline, with changes made elsewhere meanwhile
await sleep(5);
m.outbox.reset();
m = await start();
is('restart: still waiting', m.useOutbox.getState().waiting, 5);
Object.assign(srv.tracks.s1, { notesText: 'one\ntheirs\ntwo', notesBullets: '- theirs\n- a', tagIds: ['b'], title: 'Renamed elsewhere' });
let synced = 0;
m.outbox.setOnSynced(() => synced++);
await back(m);
is('back: notes combined', srv.tracks.s1.notesText, 'one\ntheirs\ntwo\nmine');
is('back: bullet points combined on their own', srv.tracks.s1.notesBullets, '- theirs\n- a\n- mine');
is('back: tags combined', srv.tracks.s1.tagIds, ['b', 'a']);
is('back: their title stays', [srv.tracks.s1.title, srv.tracks.s1.artist, srv.tracks.s1.producer, srv.tracks.s1.status], ['Renamed elsewhere', 'Me', 'Kian, Jared', 'done']);
is('back: notes', [srv.notes[note.id].body, srv.notes[n2.id].doneAt], ['kick fine', 1]);
is('back: bpm', srv.tracks.s1.currentVersion.bpm, 140);
is('back: names', [srv.tracks.s1.currentVersion.label, srv.tracks.s1.currentVersion.name], ['final', 'Radio edit']);
is('back: all gone, told once', [m.useOutbox.getState().waiting, store.has('pocket.outbox.u'), synced], [0, false, 1]);

// ---- things that went away meanwhile
m.outbox.track(structuredClone(mk('s2', { tagIds: ['a'] })));
m.outbox.track(structuredClone(mk('s3')));
srv.online = false;
toasts.length = 0;
await m.outbox.updateTrack('s2', { tagIds: ['c'] });
await m.outbox.updateTrack('s3', { title: 'x' });
const n3 = await m.outbox.addNote({ trackId: 's2', versionId: null, atMs: 1, body: 'nope' });
await m.outbox.deleteNote(n3.id);
is('offline: deleted note not shown', m.outbox.notes('s2', []), []);
srv.tags = ['a', 'b'];
delete srv.tracks.s3;
await back(m);
is('back: deleted tag skipped', srv.tracks.s2.tagIds, []);
is('back: deleted song dropped quietly', [m.useOutbox.getState().waiting, toasts.length], [0, 1]);
is('back: deleted note gone', srv.notes[n3.id], undefined);

// ---- an answer that got lost, and a server having trouble
srv.loseAnswer = true;
await m.outbox.addNote({ trackId: 's2', versionId: null, atMs: 1, body: 'once' });
await back(m);
is('lost answer: saved once', Object.values(srv.notes).filter((x) => x.body === 'once').length, 1);
srv.broken = 2;
is('trouble: kept', (await m.outbox.updateTrack('s2', { title: 'Later' })).title, 'Later');
await back(m); await back(m);
is('trouble: saved after', srv.tracks.s2.title, 'Later');

// ---- signing out and in as someone else
srv.online = false;
await m.outbox.updateTrack('s2', { title: 'Mine only' });
await sleep(5);
await m.outbox.load('other');
await back(m);
is('other account: not sent', srv.tracks.s2.title, 'Later');
await m.outbox.load('u');
await sleep(40);
is('same account again: sent', srv.tracks.s2.title, 'Mine only');

// ---- reading offline
const v = [{ id: 's2-v1', bpm: 1 }];
await m.outbox.fetchVersions('s2', async () => v);
await sleep(20);
const nope = async () => { throw new ApiErr(0, 'offline', 'x'); };
is('songs opened before', (await m.outbox.fetchVersions('s2', nope)).length, 1);
is('songs never opened', await m.outbox.fetchVersions('s9', nope).catch((e) => e.code), 'offline');

// ---- many at once
for (let i = 0; i < 60; i++) m.outbox.track(structuredClone(mk(`m${i}`)));
srv.delay = 5;
const at = Date.now();
await Promise.all(Array.from({ length: 60 }, (_, i) => m.outbox.updateTrack(`m${i}`, { status: 'done' })));
is('many: all saved', Object.values(srv.tracks).filter((x) => x.id.startsWith('m') && x.status === 'done').length, 60);
is('many: side by side', Date.now() - at < 250, true);

console.log(`outbox: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
