// Checks the automatic status (autoStatus in shared/types.ts). Run: node app/test/status.mjs
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-status-')), 'out.mjs');
await build({ entryPoints: [join(root, 'shared/types.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { autoStatus } = await import(pathToFileURL(out));

let failed = 0;
const cases = [
  [1, null, 'idea', 'length not known yet'],
  [1, 20_000, 'idea', 'a loop'],
  [1, 74_999, 'idea', 'a sketch'],
  [1, 75_000, 'wip', 'half a song'],
  [1, 104_999, 'wip', 'almost a song'],
  [1, 105_000, 'refining', 'a song at the first export'],
  [2, 20_000, 'wip', 'a loop exported twice'],
  [3, 180_000, 'refining', 'length counts more than three versions'],
  [4, 20_000, 'refining', 'four versions'],
];
for (const [versions, ms, want, what] of cases) {
  const got = autoStatus(versions, ms);
  if (got !== want) failed++, console.log(`FAIL ${what}: ${got}, not ${want}`);
}
console.log(`status: ${cases.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
