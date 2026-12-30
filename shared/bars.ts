// Bars and sections: reads them from WAV exports, and does the counting.
// FL Studio writes the project's exact tempo in an "acid" chunk ("Save tempo information") and the
// playlist's time markers in "cue " and "LIST adtl" chunks ("Save playlist markers"), after the audio.

import type { BarInfo, SongMarker, TrackVersion } from "./types";

export const MAX_MARKERS = 200;
export const MAX_MARKER_NAME = 60;
export const NO_BARS: BarInfo = { bpm: null, beats: 4, startMs: null, markers: [] };

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
/** FL's tempo has three decimals. Rounding further makes the bars drift over a song. */
export const roundBpm = (n: number) => round(n, 3);
/** A measured tempo of 200 or more is the double of the real one, unless half of it isn't a whole number (211 is 105.5). */
export const measuredBpm = (n: number | null | undefined) => (n == null ? null : n >= 200 && n % 2 === 0 ? n / 2 : n);

// ---------------------------------------------------------------- reading the file

export type ReadBytes = (start: number, end: number) => Promise<Uint8Array>;

const HEAD = 4096;
const MAX_CHUNKS = 100;
const MAX_CHUNK_BYTES = 256 * 1024;
const NOTE_NAME = /^[A-G][#b]?-?\d{1,2}$/;

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
/** UTF-8, or Latin-1 when it isn't valid UTF-8 (older FL versions). */
function text(b: Uint8Array): string {
	const end = b.indexOf(0);
	const bytes = end < 0 ? b : b.subarray(0, end);
	let raw = "";
	for (const x of bytes) raw += String.fromCharCode(x);
	try {
		raw = decodeURIComponent(raw.replace(/[^A-Za-z0-9]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`));
	} catch {
		// Latin-1 already.
	}
	return [...raw.trim()].slice(0, MAX_MARKER_NAME).join("");
}

/** Tempo and markers of a WAV file, reading only the bits around the audio. Null: not a WAV. */
export async function readWavBars(size: number, read: ReadBytes): Promise<BarInfo | null> {
	let block = await read(0, Math.min(size, HEAD));
	let from = 0;
	const get = async (at: number, n: number): Promise<Uint8Array> => {
		if (at < from || at + n > from + block.length) {
			block = await read(at, Math.min(size, at + Math.max(n, HEAD)));
			from = at;
		}
		return block.subarray(at - from, at - from + n);
	};
	const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

	const head = await get(0, 12);
	if (head.length < 12 || !["RIFF", "RF64", "BW64"].includes(ascii(head, 0, 4)) || ascii(head, 8, 4) !== "WAVE") return null;

	let rate = 0;
	let bigData = 0;
	let bpm: number | null = null;
	let beats = 4;
	const cues: { id: number; sample: number }[] = [];
	const names = new Map<number, string>();
	const lengths = new Map<number, number>();

	let at = 12;
	for (let i = 0; i < MAX_CHUNKS && at + 8 <= size; i++) {
		const h = await get(at, 8);
		if (h.length < 8) break;
		const id = ascii(h, 0, 4);
		let len = view(h).getUint32(4, true);
		const body = at + 8;
		if (id === "data") {
			// Over 4 GB the real size is in "ds64".
			if (len === 0xffffffff && bigData) len = bigData;
		} else if (["fmt ", "ds64", "acid", "cue ", "LIST"].includes(id) && len <= MAX_CHUNK_BYTES) {
			const b = await get(body, Math.min(len, size - body));
			const v = view(b);
			if (id === "fmt " && b.length >= 8) rate = v.getUint32(4, true);
			else if (id === "ds64" && b.length >= 16) bigData = v.getUint32(12, true) * 2 ** 32 + v.getUint32(8, true);
			else if (id === "acid" && b.length >= 24) {
				const tempo = v.getFloat32(20, true);
				// 0 when FL was told not to save it.
				if (tempo >= 10 && tempo <= 999) bpm = roundBpm(tempo);
				const [unit, count] = [v.getUint16(16, true), v.getUint16(18, true)];
				if ([1, 2, 4, 8, 16].includes(unit) && count >= 1 && count <= 32) beats = (count * 4) / unit;
			} else if (id === "cue " && b.length >= 4) {
				const n = Math.min(v.getUint32(0, true), Math.floor((b.length - 4) / 24));
				for (let k = 0; k < n; k++) cues.push({ id: v.getUint32(4 + k * 24, true), sample: v.getUint32(4 + k * 24 + 20, true) });
			} else if (id === "LIST" && ascii(b, 0, 4) === "adtl") {
				for (let p = 4; p + 8 <= b.length; ) {
					const kind = ascii(b, p, 4);
					const n = v.getUint32(p + 4, true);
					if (n >= 4 && p + 8 + n <= b.length) {
						const cue = v.getUint32(p + 8, true);
						if (kind === "labl") names.set(cue, text(b.subarray(p + 12, p + 8 + n)));
						else if (kind === "ltxt" && n >= 8) lengths.set(cue, v.getUint32(p + 12, true));
					}
					p += 8 + n + (n & 1);
				}
			}
		}
		at = body + len + (len & 1);
	}

	// "Save note markers" puts one on every note: those have a length and are called "C5".
	const spots = cues.filter((c) => !(lengths.get(c.id) && NOTE_NAME.test(names.get(c.id) ?? "")));
	let markers: SongMarker[] = rate ? spots.map((c) => ({ atMs: round((c.sample / rate) * 1000, 2), name: names.get(c.id) ?? "" })) : [];
	// Dozens without a name are slices of a beat, not sections of a song.
	if (markers.filter((m) => !m.name).length > 48) markers = markers.filter((m) => m.name);
	return { bpm, beats, startMs: bpm ? 0 : null, markers: tidyMarkers(markers) };
}

/** In order, one per spot (a named one wins). */
export function tidyMarkers(markers: SongMarker[]): SongMarker[] {
	const out: SongMarker[] = [];
	for (const m of [...markers].sort((a, b) => a.atMs - b.atMs)) {
		const last = out[out.length - 1];
		if (last && m.atMs - last.atMs < 1) {
			if (!last.name) last.name = m.name;
		} else out.push({ ...m });
	}
	return out.slice(0, MAX_MARKERS);
}

/**
 * What a new version starts with: what its own file says, filled in from the version before it.
 * Sections only carry over when the song is still exactly as long; otherwise they may have moved.
 */
export function carryBars(file: BarInfo | null, prev: BarInfo | null, sameLength: boolean): BarInfo | null {
	if (!prev || file?.manual) return file;
	if (file?.bpm) return !file.markers.length && sameLength && prev.markers.length ? { ...file, markers: prev.markers } : file;
	const markers = file?.markers.length ? file.markers : sameLength ? prev.markers : [];
	if (sameLength) return { ...prev, markers };
	if (prev.manual && prev.startMs != null) return { ...NO_BARS, beats: prev.beats, startMs: prev.startMs, markers, manual: true };
	return file;
}
export const sameLength = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) <= 100;

// ---------------------------------------------------------------- counting. Times are in seconds.

/** The bar lines of a version. */
export interface Grid {
	/** Where bar 1 starts (can be before the file does). */
	start: number;
	/** Length of a bar. */
	bar: number;
}
export type Timed = Pick<TrackVersion, "bpm" | "bpmManual" | "bars"> & { durationMs?: number | null };

/** Null when the tempo or bar 1 isn't known: better no bars than wrong ones. */
export function gridOf(v: Timed | null | undefined): Grid | null {
	const bpm = tempoOf(v);
	const b = v?.bars;
	if (!bpm || !b || b.startMs == null || !(b.beats > 0)) return null;
	return { start: b.startMs / 1000, bar: (b.beats * 60) / bpm };
}

/** The tempo to count with. A typed one wins, unless it's just the file's own rounded ("156BPM" for 155.8). */
export function tempoOf(v: Timed | null | undefined): number | null {
	if (!v) return null;
	const exact = v.bars?.bpm ?? null;
	if (v.bpmManual && v.bpm && !(exact && (v.bpm === Math.round(exact) || v.bpm === round(exact, 1)))) return v.bpm;
	return exact ?? v.bpm;
}

/**
 * When the sound starts, in seconds; null: it never does. `loud`: how loud each bit of it is, `perSecond` of them.
 * Hiss and what an encoder leaves in the silence before it don't count: it has to reach a hundredth of the loudest moment
 * (-40 dB). From there it goes back to where that sound came up.
 */
export function soundStart(loud: ArrayLike<number>, perSecond: number): number | null {
	let top = 0;
	for (let i = 0; i < loud.length; i++) if (loud[i]! > top) top = loud[i]!;
	if (!top) return null;
	let i = 0;
	while (loud[i]! < top * 0.01) i++;
	const back = Math.max(0, i - Math.round(perSecond * 0.02));
	while (i > back && loud[i - 1]! > top * 0.002) i--;
	return i / perSecond;
}

/** This close before a bar line counts as on it. */
const NEAR = 0.03;

export const barAt = (g: Grid, t: number) => Math.floor((t - g.start + NEAR) / g.bar) + 1;
export const barStart = (g: Grid, bar: number) => g.start + (bar - 1) * g.bar;
const nearestBar = (g: Grid, t: number) => Math.round((t - g.start) / g.bar) + 1;

/** "bar 33", or "bars 33–40" for a stretch (the last bar in it, not the one after). */
export function barText(g: Grid, at: number, end?: number | null): string {
	const a = barAt(g, at);
	const b = end != null ? Math.max(a, Math.ceil((end - g.start - NEAR) / g.bar)) : a;
	return b > a ? `bars ${a}–${b}` : `bar ${a}`;
}

/** The first and last bar that fit in the song whole (the last one's end). */
const edges = (g: Grid, duration: number) => ({ first: Math.ceil((-g.start - NEAR) / g.bar) + 1, last: Math.floor((duration - g.start + NEAR) / g.bar) + 1 });
const within = (duration: number, start: number, end: number) => ({ start: Math.max(0, start), end: Math.min(duration, end) });

/** A loop of whole bars from the bar the playhead is in. Null when not one bar fits. */
export function loopFrom(g: Grid, position: number, duration: number, bars = 8): { start: number; end: number } | null {
	const { first, last } = edges(g, duration);
	const n = Math.min(bars, last - first);
	if (n < 1) return null;
	const a = Math.min(Math.max(barAt(g, position), first), last - n);
	return within(duration, barStart(g, a), barStart(g, a + n));
}

/** A dragged loop, put on the nearest bar lines. `moved`: the edge being dragged; the other one stays. */
export function snapLoop(g: Grid, loop: { start: number; end: number }, duration: number, moved: "start" | "end"): { start: number; end: number } {
	const { first, last } = edges(g, duration);
	if (last - first < 1) return loop;
	const clamp = (n: number) => Math.min(last, Math.max(first, n));
	let a = clamp(nearestBar(g, loop.start));
	let b = clamp(nearestBar(g, loop.end));
	if (b <= a) {
		if (moved === "start") a = b - 1;
		else b = a + 1;
		if (a < first) [a, b] = [first, first + 1];
		if (b > last) [a, b] = [last - 1, last];
	}
	return within(duration, barStart(g, a), barStart(g, b));
}

// ---------------------------------------------------------------- the same spot in another version

/** Pairs of the same section in both, by name ("Chorus" the 2nd time is the 2nd "Chorus"). */
function pairs(a: SongMarker[], b: SongMarker[]): [number, number][] {
	const group = (list: SongMarker[]) => {
		const out = new Map<string, number[]>();
		for (const m of list) out.set(m.name.toLowerCase(), [...(out.get(m.name.toLowerCase()) ?? []), m.atMs / 1000]);
		return out;
	};
	const [x, y] = [group(a), group(b)];
	const out: [number, number][] = [];
	for (const [name, at] of x) {
		const to = y.get(name) ?? [];
		// No name (or FL's stand-in for one): only the order tells them apart, so they must all be there.
		if ((!name || name === "song jump") && to.length !== at.length) continue;
		at.slice(0, to.length).forEach((t, i) => out.push([t, to[i]!]));
	}
	return out.sort((p, q) => p[0] - q[0]);
}

/** The tempo is written in the file or typed, not measured from the sound. */
export const surelyTimed = (v: Timed | null | undefined) => !!tempoOf(v) && !!(v?.bars?.bpm || v?.bpmManual);

/**
 * How long a beat of `to` takes, next to one of `from`. Many files don't say where bar 1 is; their tempo alone is enough
 * for this. A measured tempo can be a little off, or half or double the real one: how long both are settles that.
 */
export function stretch(from: Timed | null | undefined, to: Timed | null | undefined): number {
	const [g, h] = [gridOf(from), gridOf(to)];
	const sure = surelyTimed(from) && surelyTimed(to);
	if (g && h && sure) return h.bar / g.bar;
	const [a, b] = [tempoOf(from), tempoOf(to)];
	if (!a || !b) return 1;
	if (sure) return a / b;
	if (Math.abs(a - b) <= 1 || sameLength(from?.durationMs, to?.durationMs)) return 1;
	if (!from?.durationMs || !to?.durationMs) return a / b;
	const longer = to.durationMs / from.durationMs;
	const off = (x: number) => Math.abs(Math.log(x / longer));
	return [a / b, (2 * a) / b, a / b / 2].reduce((best, x) => (off(x) < off(best) - 0.01 ? x : best));
}

/**
 * Where a moment in one version is in another: the same bar of the same section, so a longer intro
 * doesn't matter. Without sections in common it's the same bar number. Without a known bar 1 the files are taken to
 * start together (as FL's exports do), and it's as many beats in. Only without a tempo it's the same time.
 */
export function mapTime(t: number, from: Timed | null | undefined, to: Timed | null | undefined): number {
	if (!from || !to || from === to) return t;
	const [g, h] = [gridOf(from), gridOf(to)];
	const speed = stretch(from, to);
	const same = pairs(from.bars?.markers ?? [], to.bars?.markers ?? []);
	const origin: [number, number] = g && h ? [g.start, h.start] : [0, 0];
	// The start of the song goes with the start of the song.
	if (!same.length || (same[0]![0] > origin[0] + NEAR && same.every((p) => p[1] > origin[1] + NEAR))) same.unshift(origin);

	let i = same.length - 1;
	while (i > 0 && same[i]![0] > t + NEAR) i--;
	const [a, b] = same[i]!;
	const at = b + (t - a) * speed;
	// This section got shorter: past its end, count back from what comes next instead.
	const next = same[i + 1];
	const end = Math.min(...same.map((p) => p[1]).filter((x) => x > b + NEAR));
	if (next && Number.isFinite(end) && t > a && at >= end) return Math.max(b, end - (next[0] - t) * speed);
	return Math.max(0, at);
}

/** A loop in another version: starts at the same spot and stays as many bars long. */
export function mapLoop<L extends { start: number; end: number }>(loop: L, from: Timed | null | undefined, to: Timed | null | undefined): L {
	const start = mapTime(loop.start, from, to);
	return { ...loop, start, end: start + (loop.end - loop.start) * (from && to && from !== to ? stretch(from, to) : 1) };
}
