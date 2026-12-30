// Checks reading tempo and markers from WAV files, and the bar counting (shared/bars.ts).
// Run: node app/test/bars.mjs            Or on a real export: node app/test/bars.mjs song.wav
import { mkdtempSync, openSync, readSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { build } = createRequire(join(root, 'api/package.json'))('esbuild');
const out = join(mkdtempSync(join(tmpdir(), 'pocket-bars-')), 'out.mjs');
await build({ entryPoints: [join(root, 'shared/bars.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const B = await import(pathToFileURL(out));

if (process.argv[2]) {
  const fd = openSync(process.argv[2]);
  console.log(await B.readWavBars(statSync(process.argv[2]).size, async (a, b) => { const x = Buffer.alloc(b - a); return new Uint8Array(x.subarray(0, readSync(fd, x, 0, b - a, a))); }));
  process.exit();
}

let pass = 0, fail = 0;
const is = (what, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? pass++ : (fail++, console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`)));
const near = (what, got, want) => is(what, Math.round(got * 1000) / 1000, want);

// ---- files
const chunk = (id, body) => { const h = Buffer.alloc(8); h.write(id, 'latin1'); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body, Buffer.alloc(body.length & 1)]); };
const fmt = (rate = 44100) => { const b = Buffer.alloc(16); b.writeUInt16LE(1, 0); b.writeUInt16LE(2, 2); b.writeUInt32LE(rate, 4); b.writeUInt32LE(rate * 4, 8); b.writeUInt16LE(4, 12); b.writeUInt16LE(16, 14); return chunk('fmt ', b); };
const acid = (bpm, unit = 4, count = 4) => { const b = Buffer.alloc(24); b.writeUInt32LE(5, 0); b.writeUInt16LE(60, 4); b.writeUInt16LE(128, 6); b.writeUInt16LE(unit, 16); b.writeUInt16LE(count, 18); b.writeFloatLE(bpm, 20); return chunk('acid', b); };
const cue = (spots) => { const b = Buffer.alloc(4 + 24 * spots.length); b.writeUInt32LE(spots.length, 0); spots.forEach((s, i) => { const p = 4 + 24 * i; b.writeUInt32LE(i + 1, p); b.writeUInt32LE(s, p + 4); b.write('data', p + 8, 'latin1'); b.writeUInt32LE(s, p + 20); }); return chunk('cue ', b); };
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
const labl = (names, enc = 'utf8', len = 0) => chunk('LIST', Buffer.concat([Buffer.from('adtl'), ...names.flatMap((n, i) => [chunk('labl', Buffer.concat([u32(i + 1), Buffer.from(`${n}\0`, enc)])), ...(len ? [chunk('ltxt', Buffer.concat([u32(i + 1, len), Buffer.from('beat'), Buffer.alloc(8)]))] : [])])]));
const wav = (...chunks) => { const b = Buffer.concat([Buffer.from('WAVE'), ...chunks]); return chunk('RIFF', b); };
let bytesRead = 0;
const read = (b) => ((bytesRead = 0), B.readWavBars(b.length, async (s, e) => { bytesRead += e - s; return new Uint8Array(b.subarray(s, e)); }));
const audio = chunk('data', Buffer.alloc(3_000_001));

is('tempo and named markers after the audio', await read(wav(fmt(), audio, acid(140), cue([0, 44100, 88200]), labl(['Intro', 'Verse', 'Chorus']))), { bpm: 140, beats: 4, startMs: 0, markers: [{ atMs: 0, name: 'Intro' }, { atMs: 1000, name: 'Verse' }, { atMs: 2000, name: 'Chorus' }] });
is('without reading the audio', bytesRead < 20_000, true);
is('or before it', (await read(wav(fmt(), acid(128.5), audio))).bpm, 128.5);
is('three decimals', (await read(wav(fmt(), audio, acid(133.337)))).bpm, 133.337);
is('3/4', (await read(wav(fmt(), audio, acid(90, 4, 3)))).beats, 3);
is('tempo not saved (FL writes 0)', await read(wav(fmt(), audio, acid(0))), { bpm: null, beats: 4, startMs: null, markers: [] });
is('nothing extra in it', await read(wav(fmt(), audio)), { bpm: null, beats: 4, startMs: null, markers: [] });
is('markers without names', (await read(wav(fmt(), audio, cue([0, 441])))).markers, [{ atMs: 0, name: '' }, { atMs: 10, name: '' }]);
is('note markers are left out', (await read(wav(fmt(), audio, cue([0, 441]), labl(['C5', 'D#5'], 'utf8', 900)))).markers, []);
is('but a section called B2 stays', (await read(wav(fmt(), audio, cue([441]), labl(['B2'])))).markers.length, 1);
is('hundreds of slices are left out', (await read(wav(fmt(), audio, cue(Array.from({ length: 300 }, (_, i) => i * 500))))).markers, []);
is('names in UTF-8', (await read(wav(fmt(), audio, cue([0]), labl(['Refrão 🔥'])))).markers[0].name, 'Refrão 🔥');
is('and Latin-1', (await read(wav(fmt(), audio, cue([0]), labl(['Refrão'], 'latin1')))).markers[0].name, 'Refrão');
is('an MP3', await read(Buffer.from('ID3 something that is not a wav')), null);
is('cut off halfway', (await read(wav(fmt(), acid(100), audio).subarray(0, 5000))).bpm, 100);
is('empty', await read(Buffer.alloc(0)), null);
// The chunks of a file FL Studio 12 made, as it wrote them (first 3 of its 13 markers).
const real = (hex) => Buffer.from(hex.replace(/ /g, ''), 'hex');
is('bytes from FL itself', await read(wav(fmt(), audio,
  chunk('acid', real('05000000 3c00 8000 00000000 34000000 0400 0400 00000c43')),
  chunk('cue ', real('03000000 01000000 b1340000 64617461 00000000 00000000 b1340000 02000000 015c0100 64617461 00000000 00000000 015c0100 03000000 51830200 64617461 00000000 00000000 51830200')),
  chunk('LIST', real('6164746c 6c61626c 0e000000 01000000 536f6e67206a756d7000 6c61626c 0e000000 02000000 536f6e67206a756d7000 6c61626c 0e000000 03000000 536f6e67206a756d7000')))),
  { bpm: 140, beats: 4, startMs: 0, markers: [{ atMs: 305.87, name: 'Song jump' }, { atMs: 2020.16, name: 'Song jump' }, { atMs: 3734.44, name: 'Song jump' }] });

// ---- counting. 120 BPM: a bar is 2 s.
const v = (bpm, markers = [], more = {}, version = {}) => ({ bpm, bpmManual: false, bars: { bpm, beats: 4, startMs: 0, markers: markers.map(([s, name]) => ({ atMs: s * 1000, name })), ...more }, ...version });
const g = B.gridOf(v(120));
is('a bar at 120', g, { start: 0, bar: 2 });
is('detected tempo alone: no bars', B.gridOf({ bpm: 120, bpmManual: false, bars: null }), null);
is('nor without bar 1', B.gridOf(v(120, [], { startMs: null })), null);
is('typed tempo wins', B.tempoOf(v(120, [], {}, { bpm: 90, bpmManual: true })), 90);
is('"156BPM" in the name of a 155.8 song', B.tempoOf(v(155.8, [], {}, { bpm: 156, bpmManual: true })), 155.8);
is('labels', [B.barText(g, 0), B.barText(g, 64), B.barText(g, 63.98), B.barText(g, 63.9), B.barText(g, 64, 80), B.barText(g, 64, 65)], ['bar 1', 'bar 33', 'bar 33', 'bar 32', 'bars 33–40', 'bar 33']);
is('a file that starts at bar 5', B.barText({ start: -8, bar: 2 }, 0), 'bar 5');
is('loop from inside a bar', B.loopFrom(g, 65.3, 200), { start: 64, end: 80 });
is('near the end it moves back', B.loopFrom(g, 199, 201), { start: 184, end: 200 });
is('a short song', B.loopFrom(g, 3, 9), { start: 0, end: 8 });
is('shorter than a bar', B.loopFrom(g, 0, 1.5), null);
is('drag the end', B.snapLoop(g, { start: 64, end: 70.8 }, 200, 'end'), { start: 64, end: 70 });
is('never less than a bar', [B.snapLoop(g, { start: 64, end: 64.4 }, 200, 'end'), B.snapLoop(g, { start: 79.6, end: 80 }, 200, 'start')], [{ start: 64, end: 66 }, { start: 78, end: 80 }]);
is('stays in the song', B.snapLoop(g, { start: 190, end: 201 }, 201, 'end'), { start: 190, end: 200 });

// ---- versions
const old = v(120, [[0, 'Intro'], [16, 'Verse'], [48, 'Chorus'], [80, 'Outro']]);
const longer = v(120, [[0, 'Intro'], [32, 'Verse'], [64, 'Chorus'], [96, 'Outro']]);
near('longer intro: verse stays verse', B.mapTime(20, old, longer), 36);
near('and back', B.mapTime(36, longer, old), 20);
near('early in the intro', B.mapTime(4, old, longer), 4);
near('late in the longer intro: as far from the verse', B.mapTime(30, longer, old), 14);
near('faster', B.mapTime(20, old, v(240, [[0, 'Intro'], [16, 'Verse']])), 18);
near('no sections: same bar', B.mapTime(20, v(120), v(240)), 10);
near('MP3 with a little silence first', B.mapTime(20, v(120), v(120, [], { startMs: 50 })), 20.05);
near('nothing known: same time', B.mapTime(20, { bpm: 120, bpmManual: false, bars: null }, longer), 20);
near('sections but no tempo', B.mapTime(20, v(null, [[16, 'Verse']], { startMs: null }), v(null, [[32, 'verse']], { startMs: null })), 36);
near('one unnamed marker more: not guessed', B.mapTime(20, v(120, [[16, '']]), v(120, [[8, ''], [32, '']])), 20);
near('chorus moved to the front', B.mapTime(50, old, v(120, [[0, 'Chorus'], [32, 'Intro'], [48, 'Verse']])), 2);
const heard = (bpm, durationMs, more = {}) => ({ bpm, bpmManual: false, bars: { ...B.NO_BARS }, durationMs, ...more });
near('no tempo in the files, only measured: as many beats in', B.mapTime(20, heard(120, 100_000), heard(150, 80_000)), 16);
near('and back', B.mapTime(16, heard(150, 80_000), heard(120, 100_000)), 20);
near('bar 1 known in one of them', B.mapTime(20, v(120), heard(150, 80_000)), 16);
near('typed tempos', B.mapTime(20, heard(120, null, { bpmManual: true }), heard(160, null, { bpmManual: true })), 15);
near('measured one off: the same song', B.mapTime(60, heard(129, 100_000), heard(130, 104_000)), 60);
near('just as long: measured wrong', B.mapTime(60, heard(120, 100_000), heard(90, 100_050)), 60);
near('measured at half the tempo', B.mapTime(20, heard(75, 100_000), heard(150, 98_000)), 20);
near('at half, and faster too', B.mapTime(20, heard(60, 100_000), heard(150, 80_000)), 16);
near('100 to 150 is not mistaken for that', B.mapTime(30, heard(100, 90_000), heard(150, 60_000)), 20);
is('a loop of as many beats', B.mapLoop({ start: 20, end: 40 }, heard(120, 100_000), heard(150, 80_000)), { start: 16, end: 32 });
is('the loop comes along', B.mapLoop({ trackId: 'x', start: 16, end: 24 }, old, longer), { trackId: 'x', start: 32, end: 40 });

// ---- a new version
const file = (x) => ({ ...B.NO_BARS, ...x });
const hand = { bpm: null, beats: 4, startMs: 40, markers: [{ atMs: 9, name: 'A' }], manual: true };
is('file wins', B.carryBars(file({ bpm: 120, startMs: 0 }), hand, false), { bpm: 120, beats: 4, startMs: 0, markers: [] });
is('same length: keeps the sections', B.carryBars(file({ bpm: 120, startMs: 0 }), hand, true).markers.length, 1);
is('MP3 after a set-up one: bar 1 stays, sections do not', B.carryBars(null, hand, false), { bpm: null, beats: 4, startMs: 40, markers: [], manual: true });
is('MP3 of the same length: all of it', B.carryBars(null, hand, true), hand);
is('MP3 of another length after a WAV: unknown', B.carryBars(null, { bpm: 120, beats: 4, startMs: 0, markers: [] }, false), null);

// ---- a measured tempo
is('200 is a 100 song', [200, 210, 199.5, 100, 186, null].map(B.measuredBpm), [100, 105, 199.5, 100, 186, null]);
is('105.5 stays 211', B.measuredBpm(211), 211);

// ---- the waveform's little bars, against the lines (src/lib/waveSlots.ts)
{
  await build({ entryPoints: [join(root, 'app/src/lib/waveSlots.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out + '.slots.mjs', logLevel: 'error' });
  const { waveSlots, SLOT } = await import(pathToFileURL(out + '.slots.mjs'));
  // A kick on the first beat of every bar, as the summary of 200 has it.
  const kicks = (bars, start = 0) => { const p = Array(200).fill(0); for (let b = 0; b < bars; b++) { const at = Math.floor((start + (b * (1 - start)) / bars) * 200 + 1e-9); p[at] = 1; if (at < 199) p[at + 1] = 0.5; } return p; };
  let off = 0, wide = 0, over = 0, n = 0;
  for (const width of [320, 353.33, 390, 640, 731.5, 1008]) for (const bars of [3, 4, 5, 7, 8, 12, 16]) for (const start of [0, 0.013, 0.2]) {
    const step = (1 - start) / bars;
    const { pitch, slots } = waveSlots(kicks(bars, start), width, { first: start, step });
    n++;
    if (pitch < 3.9 || pitch > 7) wide++;
    if (slots[0].x < -0.51 || slots.at(-1).x + SLOT > width + 0.76 || slots[0].x > pitch || width - slots.at(-1).x > 2 * pitch + 0.1) over++;
    for (let b = 0; b < bars; b++) {
      const line = (start + b * step) * width;
      // (Too close to call: the summary's next piece starts right there.)
      if ((((start + b * step) * 200) % 1) > 0.984 && (((start + b * step) * 200) % 1) < 0.9999) continue;
      const i = slots.findIndex((s) => Math.abs(s.x - line) < 0.01);
      // One starts on the line, the kick is in it, and nothing of it shows before.
      if (i < 0 || slots[i].v !== 1 || (i > 0 && width / 200 <= pitch && slots[i - 1].v === 1)) off++;
    }
  }
  is(`a kick on the bar stands right behind its line (${n} waveforms)`, [off, wide, over], [0, 0, 0]);
  const plain = waveSlots(kicks(4), 353.33);
  near('without lines it goes from edge to edge', plain.slots.at(-1).x + SLOT, 353.33);
  is('no summary yet: a flat line', waveSlots(null, 100).slots.every((s) => s.v === 0.08), true);
  is('no width yet', waveSlots(kicks(4), 0).slots.length, 0);
}

{
  // Where the sound starts, a thousand measurements a second.
  const song = (silence, { hiss = 0, rise = 0 } = {}) => Array.from({ length: 3000 }, (_, i) => (i < silence ? hiss : rise && i < silence + rise ? (i - silence + 1) / rise : i % 7 ? 0.6 : 1));
  is('from the first moment', B.soundStart(song(0), 1000), 0);
  is('after 124 ms of silence', B.soundStart(song(124), 1000), 0.124);
  is('hiss before it is not the song', B.soundStart(song(124, { hiss: 0.0015 }), 1000), 0.124);
  is('something that comes up starts where it comes up', B.soundStart(song(124, { rise: 200 }), 1000), 0.124);
  is('a quiet song counts by its own loudest moment', B.soundStart(song(80).map((x) => x * 0.02), 1000), 0.08);
  is('silent all the way', [B.soundStart(Array(50).fill(0), 1000), B.soundStart([], 1000)], [null, null]);
}

console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
