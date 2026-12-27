// Where a dragged tab lands. Run: node app/test/tab-drop.mjs
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
const src = stripTypeScriptTypes(readFileSync(new URL('../src/components/desktop/tabDrop.ts', import.meta.url), 'utf8'));
const { dropTarget } = await import('data:text/javascript,' + encodeURIComponent(src));
let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
// [group: Library, test] [song]
const strip = [
  { kind: 'group', id: 'g', left: 100, right: 400, chip: { left: 100, right: 160 }, firstTabId: 'test', tabs: [{ id: 'lib', left: 165, right: 275 }, { id: 'test', left: 285, right: 395 }] },
  { kind: 'tab', id: 'song', left: 410, right: 510 },
];
const at = (x, d = { kind: 'tab', id: 'lib' }) => dropTarget(d, x, strip);
const before = (kind, id) => ({ kind: 'strip', before: { kind, id } });
is('far left of everything', at(5), before('group', 'g'));
is('left part of the label: in front of the group', at(110), before('group', 'g'));
is('right part of the label: into the group', at(150), { kind: 'group-add', groupId: 'g', beforeTabId: 'test' });
is('between two in the group', at(270), { kind: 'group-add', groupId: 'g', beforeTabId: 'test' });
is('end of the group', at(390), { kind: 'group-add', groupId: 'g', beforeTabId: null });
is('just past the group', at(405), before('tab', 'song'));
is('left half of the next tab', at(430), before('tab', 'song'));
is('past the last tab', at(900), { kind: 'strip', before: null });
is('a group goes in front of a tab', at(420, { kind: 'group', id: 'g' }), before('tab', 'song'));
is('a group goes after a tab', at(500, { kind: 'group', id: 'g' }), { kind: 'strip', before: null });
is('folded group', dropTarget({ kind: 'tab', id: 'song' }, 140, [{ ...strip[0], right: 160, tabs: [], firstTabId: 'lib' }, strip[1]]), { kind: 'group-add', groupId: 'g', beforeTabId: 'lib' });
console.log(`tab drop: ${pass} passed${fail ? `, ${fail} FAILED` : ''}`);
process.exit(fail ? 1 : 0);
