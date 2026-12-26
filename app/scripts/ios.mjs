#!/usr/bin/env node
// `npm run ios` — open the iOS project in Xcode, fast.
//
// Regenerating ios/ (expo prebuild + pod install) rewrites the Xcode project, which throws away
// Xcode's incremental build cache and forces a multi-minute full rebuild. So we only regenerate
// when something native actually changed (app.json, app icon/splash, config plugins, local native modules, native dependencies), then open Xcode and
// make sure Metro is running for Debug builds. JS-only changes never need a rebuild: save the
// file and the app on your phone fast-refreshes.
//
//   npm run ios           regenerate only if needed, open Xcode, start Metro (Debug: live reload)
//   npm run ios:release   same, but ⌘R builds Release: JS is bundled into the app, no Metro needed,
//                         so it runs anywhere (off Wi-Fi, away from the Mac) like the real app
//   npm run ios -- --force  always regenerate ios/ first (after native config changes it can't see)

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const iosDir = path.join(root, 'ios');
const stamp = path.join(iosDir, '.pocket-native-hash');
const { name } = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
const force = process.argv.includes('--force');
const release = process.argv.includes('--release');

function nativeHash() {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  // Installed versions of every direct dependency (JS-only bumps also count; cheap and safe).
  const versions = Object.keys(pkg.dependencies ?? {})
    .sort()
    .map((name) => `${name}@${lock.packages?.[`node_modules/${name}`]?.version ?? '?'}`);
  const h = createHash('sha256').update(readFileSync(path.join(root, 'app.json'))).update(versions.join('\n'));
  // App icon / splash images are baked into the native project too.
  for (const f of readdirSync(path.join(root, 'assets/images')).sort()) h.update(readFileSync(path.join(root, 'assets/images', f)));
  // Local config plugins, native modules and extension targets change the native project too.
  for (const dir of ['plugins', 'modules', 'targets']) {
    const base = path.join(root, dir);
    if (!existsSync(base)) continue;
    for (const f of readdirSync(base, { recursive: true }).map(String).sort()) {
      const full = path.join(base, f);
      if (statSync(full).isFile()) h.update(f).update(readFileSync(full));
    }
  }
  return h.digest('hex');
}

function findPod() {
  for (const p of ['pod', '/opt/homebrew/bin/pod', '/usr/local/bin/pod']) {
    if (spawnSync(p, ['--version'], { stdio: 'ignore' }).status === 0) return p;
  }
  console.error('\nCocoaPods not found. Install it once with:  brew install cocoapods\n');
  process.exit(1);
}

const run = (cmd, args, cwd = root, env = {}) => execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });

const hash = nativeHash();
const upToDate = !force && existsSync(path.join(iosDir, 'Pods')) && existsSync(stamp) && readFileSync(stamp, 'utf8') === hash;

if (upToDate) {
  console.log('› Native project is up to date — skipping prebuild and pod install.');
} else {
  console.log('› Native config changed — regenerating ios/ (one-time full Xcode build next).');
  // --no-install: run CocoaPods ourselves so Expo never tries to (re)install it.
  // The Xcode project carries the app's name: after a rename, start over instead of updating the old one.
  const renamed = existsSync(iosDir) && !existsSync(path.join(iosDir, `${name}.xcodeproj`));
  if (renamed) console.log(`› The app is called ${name} now: making a new Xcode project. Close the old one if it's open.`);
  run('npx', ['expo', 'prebuild', '-p', 'ios', '--no-install', ...(renamed ? ['--clean'] : [])], root, { EXPO_NO_GIT_STATUS: '1' });
  run(findPod(), ['install'], iosDir);
  writeFileSync(stamp, hash);
}

// Point Xcode's Run (⌘R) at Debug or Release. Release embeds the JS bundle, so no Metro.
const scheme = path.join(iosDir, `${name}.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`);
if (existsSync(scheme)) {
  const xml = readFileSync(scheme, 'utf8');
  const next = xml.replace(/(<LaunchAction\s+buildConfiguration\s*=\s*")\w+(")/, `$1${release ? 'Release' : 'Debug'}$2`);
  if (next !== xml) writeFileSync(scheme, next);
}

run('xed', [iosDir]);

if (release) {
  console.log(
    '\n› Xcode is set to build Release. Press ⌘R: the JS is bundled into the app, so it runs without Metro' +
      '\n  (no Mac or Wi-Fi needed). JS changes need another ⌘R. Run `npm run ios` to go back to live-reload Debug.\n',
  );
  process.exit(0);
}

// Debug builds load JS from Metro; start it unless it's already running.
const metroUp = await new Promise((resolve) => {
  const s = net.connect(8081, '127.0.0.1', () => (s.end(), resolve(true)));
  s.on('error', () => resolve(false));
});
if (metroUp) {
  console.log('› Metro is already running on :8081. Press ⌘R in Xcode.');
} else {
  console.log('› Starting Metro. Press ⌘R in Xcode; after that, saved changes appear on your phone instantly.\n');
  spawn('npx', ['expo', 'start'], { cwd: root, stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 0));
}
