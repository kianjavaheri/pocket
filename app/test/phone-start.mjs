// Loads the code of every iPhone screen the way the phone does: there's a `window`, but none of the
// browser's functions on it. Browser-only code that runs on load would crash the app as it opens.
//   node test/phone-start.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const app = path.resolve(import.meta.dirname, '..');
const src = path.join(app, 'src');
const shared = path.resolve(app, '../shared');

globalThis.window = globalThis;
globalThis.__DEV__ = false;
for (const k of ['addEventListener', 'removeEventListener', 'document', 'navigator', 'localStorage', 'location', 'history']) {
  Object.defineProperty(globalThis, k, { value: undefined, configurable: true, writable: true });
}

/** Stands in for React Native, Expo and other packages: anything asked of it works and does nothing. */
const stub = (name) =>
  new Proxy(function () {}, {
    get(target, k) {
      if (k === Symbol.toPrimitive) return () => name;
      if (k === Symbol.iterator) return function* () {};
      if (k === 'then') return undefined;
      if (k === '__esModule') return true;
      if (k === 'prototype') return target.prototype;
      if (k === 'OS') return 'ios';
      if (k === 'select') return (o) => o.ios ?? o.native ?? o.default;
      return stub(`${name}.${String(k)}`);
    },
    apply: () => stub(`${name}()`),
    construct: () => stub(`new ${name}`),
  });

const ENDINGS = ['', '.ios.tsx', '.ios.ts', '.native.tsx', '.native.ts', '.tsx', '.ts', '/index.tsx', '/index.ts'];
function find(base) {
  const hit = ENDINGS.map((e) => base + e).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!hit) throw new Error(`Can't find ${base}`);
  return hit;
}

const REAL = /^(react|zustand)(\/|$)/;
const compiled = new Map();
let loaded = new Map();
function load(file) {
  if (loaded.has(file)) return loaded.get(file).exports;
  const module = { exports: {} };
  loaded.set(file, module);
  if (!/\.tsx?$/.test(file)) return (module.exports = stub(path.basename(file)));
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: 'commonjs', target: 'es2022', jsx: 'react-jsx', esModuleInterop: true },
    });
    compiled.set(file, new Function('require', 'module', 'exports', `${outputText}\n//# sourceURL=${file}`));
  }
  const use = (name) => {
    if (name.startsWith('@/')) return load(find(path.join(src, name.slice(2))));
    if (name.startsWith('@shared/')) return load(find(path.join(shared, name.slice(8))));
    if (name.startsWith('.')) return load(find(path.resolve(path.dirname(file), name)));
    return REAL.test(name) ? require(name) : stub(name);
  };
  compiled.get(file)(use, module, module.exports);
  return module.exports;
}

const screens = fs
  .readdirSync(path.join(src, 'app'), { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('.web.tsx'));
let failed = 0;
for (const screen of screens) {
  loaded = new Map(); // Each on its own: which one loads first decides the order of everything else.
  try {
    load(path.join(src, 'app', screen));
  } catch (e) {
    failed++;
    console.log(`FAIL ${screen}\n  ${e.stack.split('\n').slice(0, 3).join('\n  ')}`);
  }
}
console.log(failed ? `${failed} of ${screens.length} screens crash on load` : `ALL ${screens.length} SCREENS LOAD`);
process.exit(failed ? 1 : 0);
