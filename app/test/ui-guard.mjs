// An error in an animation must not close the iPhone app (src/lib/uiGuard.ts). This runs the guard on Worklets' own frame loop
// and Reanimated's own list of view updates, with the native part made up.
//   node test/ui-guard.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const app = path.resolve(import.meta.dirname, '..');

const load = (file, mocks, more = '') => {
  const m = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(app, file), 'utf8') + more, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', 'global', code)((k) => mocks[k] ?? {}, m, m.exports, globalThis);
  return m.exports;
};

// The native side: one frame at a time, by hand.
let nextFrame = null;
let micro = [];
globalThis.__nativeRequestAnimationFrame = (f) => (nextFrame = f);
globalThis.__drainMicrotasks = () => { const q = micro; micro = []; q.forEach((f) => f()); };
globalThis.queueMicrotask = (f) => micro.push(f);
const frame = () => nextFrame(performance.now());
load('node_modules/react-native-worklets/src/runLoop/uiRuntime/requestAnimationFrame.ts', {}).setupRequestAnimationFrame();

// Without the guard the error comes out of the frame: on the phone, the end of the app.
requestAnimationFrame(() => { throw new Error('Invalid color'); });
assert.throws(frame, /Invalid color/);

const stored = {};
const guard = load('src/lib/uiGuard.ts', {
  'react-native-worklets': { runOnUISync: (f) => f(), scheduleOnRN: (f, ...a) => f(...a) },
  './storage': { kv: { get: async (k) => stored[k] ?? null, set: async (k, v) => void (stored[k] = v) } },
});
console.warn = () => {};
const settle = () => new Promise((r) => setTimeout(r, 20));

// With it: the others in the same frame still run, and so do the frames after it.
let ran = 0;
nextFrame = null;
load('node_modules/react-native-worklets/src/runLoop/uiRuntime/requestAnimationFrame.ts', {}).setupRequestAnimationFrame();
load('src/lib/uiGuard.ts', {
  'react-native-worklets': { runOnUISync: (f) => f(), scheduleOnRN: (f, ...a) => f(...a) },
  './storage': { kv: { get: async (k) => stored[k] ?? null, set: async (k, v) => void (stored[k] = v) } },
});
const bad = () => { requestAnimationFrame(bad); throw new Error('Invalid color'); };
requestAnimationFrame(bad);
requestAnimationFrame(() => ran++);
requestAnimationFrame(() => queueMicrotask(() => { throw new Error('in a microtask'); }));
for (let i = 0; i < 120; i++) frame();
assert.equal(ran, 1);
await settle();
const log = stored['pocket.uiErrors'];
assert.deepEqual(log.filter((e) => e.error.includes('Invalid color')).map((e) => e.times), [1, 10, 100]);
assert.equal(log.filter((e) => e.where === 'microtask').length, 1);

// A frame that was cancelled stays cancelled.
const id = requestAnimationFrame(() => ran++);
cancelAnimationFrame(id);
frame();
assert.equal(ran, 1);

// A view that can't take its update: the next update still gets there.
let given = 0;
let fail = true;
let finalizers = [];
globalThis._tagToJSPropNamesMapping = {};
globalThis.__requestMapperRunFinalizer = (f) => finalizers.push(f);
globalThis._updateProps = () => { given++; if (fail) throw new Error('Exception in HostFunction'); };
globalThis._maybeFlushUIUpdatesQueue = () => { if (fail) throw new Error('Exception in HostFunction: commit'); };
load('node_modules/react-native-reanimated/src/updateProps/updateProps.native.ts', {
  'react-native-worklets': { scheduleOnUI: (f) => f(), scheduleOnRN: () => {} },
  '../featureFlags': { getStaticFeatureFlag: () => false },
});
guard.guardUpdates();
const update = () => { UpdatePropsManager.update({ value: [{ tag: 1, shadowNodeWrapper: {} }] }, { opacity: 1 }); const f = finalizers; finalizers = []; f.forEach((x) => x()); };
update();
fail = false;
update();
assert.equal(given, 2);
await settle();
assert.deepEqual(stored['pocket.uiErrors'].slice(-2).map((e) => e.where), ['styles', 'views']);

console.log('ok: an animation that goes wrong is skipped and written down, and the rest goes on');
process.exit(0);
