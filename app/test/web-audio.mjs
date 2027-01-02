// Checks that the desktop/browser player never reuses a speaker connection that sat idle (it comes back silent).
// Run: node app/test/web-audio.mjs
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-audio-')), 'out.mjs');
await build({
  stdin: { contents: `export { engine } from './src/lib/engine.web';`, resolveDir: join(root, 'app') },
  bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error',
  plugins: [{ name: 'desktop', setup: (b) => b.onLoad({ filter: /lib\/desktop\.ts$/ }, () => ({ contents: 'export const isDesktop = true;' })) }],
});

let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));

// A pretend clock: the computer's time, timers, and one audio clock per context.
let now = 1_000_000, timers = [], id = 0;
Date.now = () => now;
globalThis.setTimeout = (fn, ms) => (timers.push({ id: ++id, at: now + ms, fn }), id);
globalThis.clearTimeout = (t) => void (timers = timers.filter((x) => x.id !== t));
const contexts = [];
const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
const node = () => ({ gain: param(), connect: (n) => n });
class Ctx {
  static stuck = false;
  constructor(o = {}) { this.sampleRate = o.sampleRate ?? 48000; this.state = 'running'; this.currentTime = 0; this.stuck = Ctx.stuck; this.started = []; contexts.push(this); }
  createGain() { return node(); }
  createBufferSource() { const s = { ...node(), playbackRate: param(), start: (_, at) => { this.started.push(at); this.source = s; }, stop() {}, onended: null }; return s; }
  async resume() { this.state = 'running'; }
  async close() { this.state = 'closed'; }
}
globalThis.AudioContext = Ctx;
let decodes = 0;
globalThis.OfflineAudioContext = class { constructor(_, __, rate) { this.rate = rate; } async decodeAudioData() { decodes++; return { duration: 200, length: 200 * this.rate, numberOfChannels: 2, sampleRate: this.rate, getChannelData: () => new Float32Array(200 * this.rate) }; } };
globalThis.AudioBuffer = class { constructor(o) { Object.assign(this, o); this.duration = o.length / o.sampleRate; } copyToChannel() {} };
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });

const settle = () => new Promise((r) => setImmediate(r));
/** Awake: everything runs. Checks the player every 200 ms, as the app does while playing. */
const awake = async (s, poll = false) => {
  for (let t = 0; t < s * 1000; t += 200) {
    now += 200;
    for (const c of contexts) if (c.state === 'running' && !c.stuck) c.currentTime += 0.2;
    for (const x of timers.filter((x) => x.at <= now)) { timers = timers.filter((y) => y !== x); x.fn(); }
    if (poll) await engine.status();
  }
  await settle();
};
/** Asleep: only the computer's clock moves; timers and audio stand still. */
let sleptMs = 0;
const asleep = (s) => { now += s * 1000; sleptMs += s * 1000; };
const open = () => contexts.filter((c) => c.state !== 'closed').length;
const at = async () => Math.round((await engine.status()).position);
const press = async (n) => { engine.unlock(); engine.pause(); await engine.load({ id: n, url: n, filename: n }, 0, null); engine.play(); };

// The silent element that gets Pocket the play keys, and what the computer is told.
const elements = [];
globalThis.Audio = class { constructor() { this.paused = true; elements.push(this); } addEventListener(_, fn) { this.started = fn; } async play() { this.paused = false; this.started?.(); } pause() { this.told = session.playbackState; this.paused = true; } };
globalThis.MediaMetadata = class { constructor(m) { Object.assign(this, m); } };
const session = { metadata: null, handlers: {}, setActionHandler(a, h) { this.handlers[a] = h; }, setPositionState(p) { this.at = p; } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaSession: session, vendor: 'Apple Computer, Inc.' } });
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => now - sleptMs } }); // Stands still while a Mac sleeps.
const back = {};
globalThis.window = { addEventListener: (type, fn) => void (back[type] = fn), matchMedia: () => ({ matches: false }), screen: { width: 1440, height: 900 } };

const { engine } = await import(pathToFileURL(out));

await press('a');
is('plays', contexts[0].started.length, 1);
await awake(60, true);
is('one connection for a whole song', contexts.length, 1);
is('position moves', await at(), 60);

engine.pause();
await awake(5);
engine.unlock(); engine.play();
is('a short pause keeps the connection', contexts.length, 1);
engine.pause();
await awake(30);
is('let go after a while', open(), 0);
is('position kept', await at(), 60);
engine.unlock(); engine.play();
is('a new one to play on', [contexts.length, open()], [2, 1]);
is('from the same place', Math.round(contexts[1].started[0]), 60);
is('at the same sample rate', contexts[1].sampleRate, contexts[0].sampleRate);

engine.pause();
await awake(2);
asleep(3600);
await press('b');
is('slept while paused: another song gets a new connection', [contexts.length, open()], [3, 1]);
engine.pause();
asleep(3600);
engine.unlock(); engine.play();
is('slept while paused: the same song too', [contexts.length, open()], [4, 1]);

await awake(10, true);
asleep(3600);
await awake(1, true);
is('slept while playing: goes on with a new connection', [contexts.length, open()], [5, 1]);
is('from about the same place', [Math.abs((await at()) - 11) <= 1, (await engine.status()).playing], [true, true]);

Ctx.stuck = contexts.at(-1).stuck = true;
await awake(4, true);
is('stalled: one new connection', contexts.length, 6);
await awake(20, true);
is('and no more while that one waits', contexts.length, 6);
Ctx.stuck = contexts.at(-1).stuck = false;
await awake(2, true);

engine.stop();
await awake(30);
const before = decodes;
await engine.prepare({ id: 'c', url: 'c', filename: 'c' });
is('loading ahead leaves the speakers closed', [open(), decodes - before], [0, 1]);

{
  // Keys on the keyboard.
  const heard = [];
  engine.onRemote((e) => heard.push(e.command));
  const [el] = elements;
  await press('keys');
  engine.setNowPlaying({ title: 'Keys', artist: '', album: '' }, true, true);
  is('one element', elements.length, 1);
  is('plays along', [el.paused, el.loop, session.playbackState], [false, true, 'playing']);
  is('with the length of the song', session.at.duration, 200);
  await awake(5, true);
  is('goes on', el.paused, false);
  engine.seek(60);
  is('told about a jump', session.at.position, 60);
  engine.pause();
  is('rests with the song', [el.paused, session.playbackState], [true, 'paused']);
  session.handlers.play(); session.handlers.nexttrack(); session.handlers.previoustrack();
  is('keys come through', heard, ['play', 'next', 'previous']);
  is('told before the silence stops', el.told, 'paused');

  // The Mac's web view presses pause when the computer goes to sleep, and play when it wakes up.
  engine.onRemote(({ command }) => (command === 'play' ? engine.play() : command === 'pause' && engine.pause()));
  const plays = () => heard.filter((c) => c === 'play').length;
  heard.length = 0;
  engine.play();
  session.handlers.pause(); asleep(600); session.handlers.play();
  is('waking up: stays paused', [plays(), el.paused, session.playbackState], [0, true, 'paused']);
  session.handlers.play();
  is('the play key after that', [plays(), el.paused], [1, false]);
  session.handlers.pause(); await awake(5); session.handlers.play();
  is('pause and play without sleeping', [plays(), el.paused], [2, false]);
  session.handlers.pause(); await awake(5); session.handlers.pause(); asleep(600); session.handlers.play();
  is('paused before sleeping: the play key works', [plays(), el.paused], [3, false]);
  engine.pause();
  void el.play();
  is('the silence started by the web view stops again', el.paused, true);
  back.focus();
  is('to the front: takes the keys', el.paused, false);
  await awake(1);
  is('without playing', [el.paused, session.playbackState], [true, 'paused']);
  engine.unlock(); // Pressed, and then the song couldn't be loaded.
  await awake(3);
  is('nothing came of it', el.paused, true);
  engine.stop();
  back.focus();
  is('no song: leaves the keys alone', [el.paused, session.metadata], [true, null]);
}

// Faster and slower. Positions stay in the song's own seconds.
{
  engine.stop();
  engine.setSpeed(0.5, false);
  await press('a');
  const c = contexts.at(-1);
  await awake(10, true);
  is('half as fast: half as far', await at(), 5);
  is('and the computer is told', session.at.playbackRate, 0.5);
  const starts = c.started.length;
  engine.setSpeed(2, false);
  await settle();
  is('another speed: no restart', c.started.length, starts);
  await awake(10, true);
  is('on from where it was', await at(), 25);
  engine.setLoop({ start: 20, end: 30 });
  await awake(5, true);
  is('round a loop', await at(), 25);
  engine.setLoop(null);
  engine.setSpeed(1.25, true);
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  for (let i = 0; i < 400 && c.started.length === starts; i++) await settle();
  is('with its pitch: another sound, from the same spot in it', [c.started.length, Math.round(c.started.at(-1) * 10) / 10], [starts + 1, 20]);
  await awake(8, true);
  is('and it goes on at that speed', await at(), 35);
  engine.setSpeed(1, true);
  await settle();
  is('back to as it is', Math.round(c.started.at(-1)), 35);
  await awake(5, true);
  is('at its own speed', await at(), 40);
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
