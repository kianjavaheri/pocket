// The editor's clips: where they sit, what happens to them, and the file they become. Nothing here
// changes the sound that was brought in: a clip is only "from here to there" of a file.
import { barStart, type Grid, gridOf, NO_BARS, tidyMarkers } from "./bars";
import type { BarInfo, TrackVersion } from "./types";
import { codec, cutBars, type Wav, type WavFile, wavHeader } from "./wav";

/** What the clips need to know about a file. */
export interface EditSource {
	id: string;
	name: string;
	rate: number;
	frames: number;
	/** Its tempo, bars and sections, when known. */
	timed: Pick<TrackVersion, "bpm" | "bpmManual" | "bars"> | null;
}
export type SourceOf = (id: string) => EditSource;

export interface Clip {
	id: string;
	src: string;
	/** The part of the file it plays, in the file's own samples. */
	in: number;
	out: number;
	/** Where it starts on the track, in seconds. */
	at: number;
	/** 1 = as it was. */
	gain: number;
	/** Seconds. */
	fadeIn: number;
	fadeOut: number;
	muted?: boolean;
	name?: string;
	/** How fast it plays: 2 is twice as fast and half as long. None: as it is. */
	speed?: number;
	/** Its pitch stays as it is then. Otherwise it goes along, like on a tape. */
	keepPitch?: boolean;
	/** Which layer it's on. Layers play together; none is the first one. */
	lane?: number;
}

export interface Edit {
	/** Layer by layer, and in each always in the order they play. */
	clips: Clip[];
	/** No gaps: on the first layer every clip starts where the one before it ends. The others lie on top of it, wherever they're put. */
	joined: boolean;
	/** The files brought in, in order. */
	sources: string[];
}

export const EMPTY: Edit = { clips: [], joined: true, sources: [] };
/** Seconds. Shorter clips can't be heard or grabbed. */
export const MIN_CLIP = 0.02;
export const MAX_CLIPS = 500;
export const MAX_LANES = 8;
/** Fade on an edge that was cut, so it can't click. */
export const EDGE = 0.002;

let count = 0;
const newId = () => `c${Date.now().toString(36)}${(++count).toString(36)}`;

export const speedOf = (c: Pick<Clip, "speed">) => c.speed ?? 1;
/** How many samples of its file go by in a second of the track. */
export const rateOf = (c: Pick<Clip, "src" | "speed">, of: SourceOf) => of(c.src).rate * speedOf(c);
export const lengthOf = (c: Clip, of: SourceOf) => (c.out - c.in) / rateOf(c, of);
export const endOf = (c: Clip, of: SourceOf) => c.at + lengthOf(c, of);
export const totalOf = (e: Edit, of: SourceOf) => e.clips.reduce((t, c) => Math.max(t, endOf(c, of)), 0);

export const laneOf = (c: Clip) => c.lane ?? 0;
export const lanesOf = (e: Edit) => e.clips.reduce((n, c) => Math.max(n, laneOf(c) + 1), 1);
export const inLane = (e: Edit, lane: number) => e.clips.filter((c) => laneOf(c) === lane);
/** The first layer when it's kept without gaps. Clips there have no place of their own, only an order. */
const isJoined = (e: Edit, lane: number) => e.joined && lane === 0;

/** Closes the gaps, or (with gaps allowed) pushes clips on top of each other apart. `moved` ones get their spot. */
function tidy(e: Edit, of: SourceOf, moved?: Set<string>): Edit {
	return { ...e, clips: Array.from({ length: lanesOf(e) }, (_, l) => (isJoined(e, l) ? close(inLane(e, l), of) : spread(inLane(e, l), of, moved))).flat() };
}
function close(clips: Clip[], of: SourceOf): Clip[] {
	let t = 0;
	return clips.map((c) => {
		const at = t;
		t += lengthOf(c, of);
		return c.at === at ? c : { ...c, at };
	});
}
function spread(clips: Clip[], of: SourceOf, moved?: Set<string>): Clip[] {
	let t = 0;
	const key = new Map(clips.map((c) => [c.id, c.at]));
	if (moved) {
		// Dropped on the first half of a clip: goes before it. On the second half: after it.
		for (const p of clips) {
			if (moved.has(p.id)) continue;
			const m = clips.find((x) => moved.has(x.id) && x.at > p.at && x.at < p.at + lengthOf(p, of) / 2);
			if (m) key.set(p.id, m.at + 1e-6);
		}
	}
	const sorted = [...clips].sort((a, b) => key.get(a.id)! - key.get(b.id)! || Number(moved?.has(b.id) ?? 0) - Number(moved?.has(a.id) ?? 0));
	return sorted.map((c) => {
		// A hair of overlap is rounding, not two clips in one spot.
		const at = c.at < t - 1e-7 ? t : Math.max(0, c.at);
		t = at + lengthOf(c, of);
		return at === c.at ? c : { ...c, at };
	});
}

const patch = (e: Edit, id: string, p: Partial<Clip>): Edit => ({ ...e, clips: e.clips.map((c) => (c.id === id ? { ...c, ...p } : c)) });
export const patchClips = (e: Edit, ids: Iterable<string>, p: Partial<Clip>): Edit => {
	const set = new Set(ids);
	return { ...e, clips: e.clips.map((c) => (set.has(c.id) ? { ...c, ...p } : c)) };
};

/** Plays clips faster or slower. The ones behind them close up, or make room. */
export function setSpeed(e: Edit, ids: Iterable<string>, speed: number, keepPitch: boolean, of: SourceOf): Edit {
	const set = new Set(ids);
	const clips = e.clips.map((c) => {
		if (!set.has(c.id)) return c;
		const { speed: _, keepPitch: __, ...as } = c;
		const next: Clip = speed === 1 ? as : { ...as, speed, ...(keepPitch ? { keepPitch } : null) };
		// Fades stay as long as they are, as far as they fit.
		const length = lengthOf(next, of);
		const both = c.fadeIn + c.fadeOut;
		return both > length ? { ...next, fadeIn: (c.fadeIn / both) * length, fadeOut: (c.fadeOut / both) * length } : next;
	});
	return tidy({ ...e, clips }, of);
}

export const wholeClip = (s: EditSource, at = 0): Clip => ({ id: newId(), src: s.id, in: 0, out: s.frames, at, gain: 1, fadeIn: 0, fadeOut: 0 });

/** Puts files at the end of the first layer, whole. */
export function addSources(e: Edit, added: EditSource[], of: SourceOf): Edit {
	const clips = [...e.clips];
	let at = totalOf({ ...e, clips: inLane(e, 0) }, of);
	for (const s of added) {
		clips.push(wholeClip(s, at));
		at += s.frames / s.rate;
	}
	return tidy({ ...e, clips, sources: [...new Set([...e.sources, ...added.map((s) => s.id)])] }, of);
}

export const removeSource = (e: Edit, id: string, of: SourceOf): Edit => tidy({ ...e, clips: e.clips.filter((c) => c.src !== id), sources: e.sources.filter((s) => s !== id) }, of);
/** Every file whole again, one after the other. */
export const startOver = (e: Edit, of: SourceOf): Edit => addSources({ ...EMPTY, joined: e.joined }, e.sources.map(of), of);
export const setJoined = (e: Edit, joined: boolean, of: SourceOf): Edit => tidy({ ...e, joined }, of);

export function removeClips(e: Edit, ids: Iterable<string>, of: SourceOf): Edit {
	const gone = new Set(ids);
	return tidy({ ...e, clips: e.clips.filter((c) => !gone.has(c.id)) }, of);
}

/** Where a dragged clip would go in a track without gaps: the opening nearest to its left edge. */
function slotFor(others: Clip[], left: number, of: SourceOf): number {
	const openings = [0];
	for (const c of others) openings.push(openings[openings.length - 1]! + lengthOf(c, of));
	return openings.reduce((best, t, i) => (Math.abs(t - left) < Math.abs(openings[best]! - left) ? i : best), 0);
}

/** Puts clips in where their `at` says. On a first layer without gaps they go into the nearest opening, in a row. */
function putIn(e: Edit, clips: Clip[], of: SourceOf): Edit {
	const ids = new Set(clips.map((c) => c.id));
	const base = inLane(e, 0);
	const first = clips.find((c) => laneOf(c) === 0);
	const i = e.joined && first ? slotFor(base, first.at, of) : 0;
	return tidy({ ...e, clips: [...base.slice(0, i), ...clips, ...base.slice(i), ...e.clips.filter((c) => laneOf(c) > 0)] }, of, ids);
}

/** Drags clips by some seconds, and `down` some layers. The others make room. */
export function moveClips(e: Edit, ids: Iterable<string>, by: number, of: SourceOf, down = 0): Edit {
	const set = new Set(ids);
	const mine = e.clips.filter((c) => set.has(c.id));
	if (!mine.length) return e;
	const shift = Math.max(by, -Math.min(...mine.map((c) => c.at)));
	const lanes = mine.map(laneOf);
	const to = Math.max(-Math.min(...lanes), Math.min(MAX_LANES - 1 - Math.max(...lanes), down));
	const moved = mine.map((c) => ({ ...c, at: c.at + shift, ...(to ? { lane: laneOf(c) + to || undefined } : null) }));
	return putIn({ ...e, clips: e.clips.filter((c) => !set.has(c.id)) }, moved, of);
}

/** Copies, right behind the ones copied. Tells which ones are new. */
export function cloneClips(e: Edit, ids: Iterable<string>, of: SourceOf): { edit: Edit; ids: string[] } {
	const set = new Set(ids);
	const from = e.clips.filter((c) => set.has(c.id));
	if (!from.length) return { edit: e, ids: [] };
	// They stay together: as far along as the layer that needs it most. (Without gaps, the first layer decides.)
	const lanes = [...new Set(from.map(laneOf))];
	const by = (isJoined(e, lanes[0]!) ? [0] : lanes).map((l) => {
		const mine = from.filter((c) => laneOf(c) === l);
		return endOf(mine[mine.length - 1]!, of) - mine[0]!.at;
	});
	return pasteClips(e, from, Math.min(...from.map((c) => c.at)) + Math.max(...by), of);
}
/** Puts copies of these clips in from `start` on, on their own layers. Later clips move along. */
export function pasteClips(e: Edit, from: Clip[], start: number, of: SourceOf): { edit: Edit; ids: string[] } {
	if (!from.length || e.clips.length + from.length > MAX_CLIPS) return { edit: e, ids: [] };
	const first = Math.min(...from.map((c) => c.at));
	const made = from.map((c) => ({ ...c, id: newId(), at: start + c.at - first }));
	return { edit: putIn({ ...e, sources: [...new Set([...e.sources, ...made.map((c) => c.src)])] }, made, of), ids: made.map((c) => c.id) };
}

/** Gives a clip a number (1 = plays first on its layer). The others keep their order. */
export function numberClip(e: Edit, id: string, n: number, of: SourceOf): Edit {
	const c = e.clips.find((x) => x.id === id);
	if (!c) return e;
	const lane = laneOf(c);
	const were = inLane(e, lane);
	const others = were.filter((x) => x.id !== id);
	const i = Math.max(0, Math.min(others.length, Math.round(n) - 1));
	const clips = [...others.slice(0, i), c, ...others.slice(i)];
	const rest = e.clips.filter((x) => laneOf(x) !== lane);
	if (isJoined(e, lane)) return tidy({ ...e, clips: [...clips, ...rest] }, of);
	// The gaps stay where they were: after the first, second, third clip…
	const gaps = were.map((x, k) => x.at - (k ? endOf(were[k - 1]!, of) : 0));
	let t = 0;
	const placed = clips.map((x, k) => {
		const at = t + gaps[k]!;
		t = at + lengthOf(x, of);
		return { ...x, at };
	});
	return tidy({ ...e, clips: [...placed, ...rest] }, of);
}
/** Its number on its layer. */
export const numberOf = (e: Edit, id: string) => {
	const c = e.clips.find((x) => x.id === id);
	return c ? inLane(e, laneOf(c)).indexOf(c) + 1 : 0;
};

/** Moves one end of a clip to a sample of its file. Never past the file, the other end, or a neighbour. */
export function trimClip(e: Edit, id: string, edge: "in" | "out", frame: number, of: SourceOf): Edit {
	const c = e.clips.find((x) => x.id === id);
	if (!c) return e;
	const lane = inLane(e, laneOf(c));
	const i = lane.indexOf(c);
	const joined = isJoined(e, laneOf(c));
	const s = of(c.src);
	const rate = rateOf(c, of);
	const min = Math.ceil(MIN_CLIP * rate);
	if (edge === "in") {
		let low = 0;
		if (!joined) low = Math.max(0, c.in - Math.floor((c.at - (i ? endOf(lane[i - 1]!, of) : 0)) * rate + 1e-6));
		const to = Math.max(low, Math.min(c.out - min, Math.round(frame)));
		return tidy(patch(e, id, { in: to, at: c.at + (to - c.in) / rate }), of);
	}
	let high = s.frames;
	const next = lane[i + 1];
	if (!joined && next) high = Math.min(high, c.in + Math.floor((next.at - c.at) * rate + 1e-6));
	return tidy(patch(e, id, { out: Math.min(high, Math.max(c.in + min, Math.round(frame))) }), of);
}

/** Plays another part of the file, the clip staying where it is. */
export function slipClip(e: Edit, id: string, by: number, of: SourceOf): Edit {
	const c = e.clips.find((x) => x.id === id);
	if (!c) return e;
	const d = Math.max(-c.in, Math.min(of(c.src).frames - c.out, Math.round(by)));
	return d ? patch(e, id, { in: c.in + d, out: c.out + d }) : e;
}

/** Cuts a clip in two at a sample of its file. */
export function sliceClip(e: Edit, id: string, frame: number, of: SourceOf): { edit: Edit; made: string | null } {
	const i = e.clips.findIndex((c) => c.id === id);
	const c = e.clips[i];
	const none = { edit: e, made: null };
	if (!c || e.clips.length >= MAX_CLIPS) return none;
	const rate = rateOf(c, of);
	const at = Math.round(frame);
	const min = Math.ceil(MIN_CLIP * rate);
	if (at - c.in < min || c.out - at < min) return none;
	const made = newId();
	const a = { ...c, out: at, fadeOut: 0, fadeIn: Math.min(c.fadeIn, (at - c.in) / rate) };
	const b = { ...c, id: made, in: at, at: c.at + (at - c.in) / rate, fadeIn: 0, fadeOut: Math.min(c.fadeOut, (c.out - at) / rate) };
	return { edit: tidy({ ...e, clips: [...e.clips.slice(0, i), a, b, ...e.clips.slice(i + 1)] }, of), made };
}

/** Keeps only these parts (samples of the file) of each clip. A clip with no parts goes. */
export function keepParts(e: Edit, parts: Map<string, [number, number][]>, of: SourceOf): Edit {
	const clips = e.clips.flatMap((c) => {
		const keep = parts.get(c.id);
		if (!keep) return [c];
		const rate = rateOf(c, of);
		return keep.map(([a, b], i) => ({
			...c,
			id: i ? newId() : c.id,
			in: a,
			out: b,
			at: c.at + (a - c.in) / rate,
			fadeIn: a === c.in ? c.fadeIn : 0,
			fadeOut: b === c.out ? c.fadeOut : 0,
		}));
	});
	return clips.length > MAX_CLIPS ? e : tidy({ ...e, clips }, of);
}

/** The clip at a moment: one that `better` likes, or else the one on the first layer that has any. */
export const clipAt = (e: Edit, t: number, of: SourceOf, better?: (c: Clip) => boolean) => {
	const there = e.clips.filter((c) => t >= c.at && t < endOf(c, of));
	return (better && there.find(better)) ?? there[0];
};

// ---------------------------------------------------------------- where to cut

/** Bar lines and sections of a file, and its two ends, near a moment (seconds of the file). */
export function linesNear(s: EditSource, t: number, reach: number): number | null {
	const grid = gridOf(s.timed);
	const end = s.frames / s.rate;
	const spots = [0, end, ...(s.timed?.bars?.markers ?? []).map((m) => m.atMs / 1000)];
	if (grid) spots.push(nearestLine(grid, t));
	let best: number | null = null;
	for (const x of spots) if (x >= 0 && x <= end && Math.abs(x - t) <= reach && (best === null || Math.abs(x - t) < Math.abs(best - t))) best = x;
	return best;
}
const nearestLine = (g: Grid, t: number) => barStart(g, Math.round((t - g.start) / g.bar) + 1);

/** How far a cut may move to land where the wave crosses zero. */
const ZERO_REACH = 0.01;
/**
 * The sample nearest to this one where the wave crosses zero on its way up. Cuts that all cross the
 * same way fit onto each other without a click. Any crossing will do when there's none on the way
 * up, then the quietest spot.
 */
export function zeroNear(channels: Float32Array[], frame: number, rate: number): number {
	const [a, b] = [channels[0]!, channels[1] ?? channels[0]!];
	const n = a.length;
	const at = Math.max(0, Math.min(n, Math.round(frame)));
	if (at === 0 || at === n) return at;
	const mid = (i: number) => a[i]! + b[i]!;
	const reach = Math.round(ZERO_REACH * rate);
	let any = -1;
	let quiet = at;
	for (let d = 0; d <= reach; d++) {
		for (const i of d ? [at - d, at + d] : [at]) {
			if (i < 1 || i >= n) continue;
			const [p, q] = [mid(i - 1), mid(i)];
			if (p < 0 && q >= 0) return i;
			if (any < 0 && ((p > 0 && q <= 0) || (p === 0 && q === 0))) any = i;
			if (Math.abs(q) < Math.abs(mid(quiet))) quiet = i;
		}
	}
	return any >= 0 ? any : quiet;
}

/**
 * The parts of a stretch that can be heard, as samples. With `gap` (seconds), quiet of at least that
 * long inside it is left out too, not only at the two ends.
 */
export function soundIn(channels: Float32Array[], from: number, to: number, rate: number, o: { db: number; room: number; gap?: number }): [number, number][] {
	const level = 10 ** (o.db / 20);
	const room = Math.round(o.room * rate);
	const gap = o.gap ? Math.max(1, Math.round(o.gap * rate)) : Infinity;
	const runs: [number, number][] = [];
	let first = -1;
	let last = -1;
	for (let i = from; i < to; i++) {
		if (!channels.some((c) => Math.abs(c[i]!) > level)) continue;
		if (first < 0) first = i;
		else if (i - last > gap) {
			runs.push([first, last + 1]);
			first = i;
		}
		last = i;
	}
	if (first >= 0) runs.push([first, last + 1]);
	return runs.map(([a, b]) => [Math.max(from, a - room), Math.min(to, b + room)] as [number, number]).reduce<[number, number][]>((out, r) => {
		const p = out[out.length - 1];
		if (p && r[0] <= p[1]) p[1] = r[1];
		else out.push(r);
		return out;
	}, []);
}

// ---------------------------------------------------------------- what's heard

/** A stretch of one file, played as it is. Clips that only have a cut between them are one stretch, so that cut can't be heard. */
export interface Segment {
	src: string;
	in: number;
	out: number;
	at: number;
	end: number;
	gain: number;
	/** Seconds, with the tiny fade of a cut edge included. */
	fadeIn: number;
	fadeOut: number;
	lane: number;
	speed: number;
	keepPitch: boolean;
}

export function segmentsOf(e: Edit, of: SourceOf): Segment[] {
	const heard = e.clips.filter((c) => !c.muted);
	const out: Segment[] = [];
	for (const c of heard) {
		const end = endOf(c, of);
		const p = out[out.length - 1];
		const [speed, keepPitch] = [speedOf(c), !!c.keepPitch && speedOf(c) !== 1];
		if (p && p.speed === speed && p.keepPitch === keepPitch && p.lane === laneOf(c) && p.src === c.src && p.out === c.in && Math.abs(p.end - c.at) < 1e-6 && p.gain === c.gain && !p.fadeOut && !c.fadeIn) Object.assign(p, { out: c.out, end, fadeOut: c.fadeOut });
		else out.push({ src: c.src, in: c.in, out: c.out, at: c.at, end, gain: c.gain, fadeIn: c.fadeIn, fadeOut: c.fadeOut, lane: laneOf(c), speed, keepPitch });
	}
	for (const [i, s] of out.entries()) {
		// The file's own beginning and end stay exactly as they are, where the layer begins and ends with them.
		if (s.in > 0 || out[i - 1]?.lane === s.lane) s.fadeIn = Math.max(s.fadeIn, EDGE);
		if (s.out < of(s.src).frames || out[i + 1]?.lane === s.lane) s.fadeOut = Math.max(s.fadeOut, EDGE);
		const length = s.end - s.at;
		const both = s.fadeIn + s.fadeOut;
		if (both > length) [s.fadeIn, s.fadeOut] = [(s.fadeIn / both) * length, (s.fadeOut / both) * length];
	}
	return out;
}

/** How loud a segment is this many seconds in. */
export function levelAt(s: Segment, t: number): number {
	const left = s.end - s.at - t;
	return s.gain * Math.min(1, s.fadeIn ? Math.max(0, t / s.fadeIn) : 1, s.fadeOut ? Math.max(0, left / s.fadeOut) : 1);
}

export type Format = Pick<Wav, "rate" | "channels" | "bits" | "float" | "frame">;
/** Files that are all alike keep their exact quality: the sound is copied, not worked out again. */
export function formatFor(files: Wav[]): { format: Format; copy: boolean } {
	const [a] = files;
	if (!a) throw new Error("There's nothing on the track.");
	const { rate, channels, bits, float, frame } = a;
	if (files.every((f) => f.rate === rate && f.channels === channels && f.bits === bits && f.float === float)) return { format: { rate, channels, bits, float, frame }, copy: true };
	const n = Math.min(2, Math.max(...files.map((f) => f.channels)));
	const wide = files.some((f) => f.float);
	const depth = wide ? 32 : 24;
	return { format: { rate: Math.max(...files.map((f) => f.rate)), channels: n, bits: depth, float: wide, frame: (n * depth) / 8 }, copy: false };
}

/**
 * The track's stretches in samples: where each goes at `rate`, and which part of its file (at that rate, and its speed) it plays.
 * `skip`: rounding can put one a sample before the end of the one ahead of it. It starts that much later instead.
 */
export function spotsOf(e: Edit, of: SourceOf, rate: number) {
	const ends = new Map<number, number>();
	return segmentsOf(e, of).flatMap((s) => {
		const start = Math.round(s.at * rate);
		const from = Math.round((s.in / rateOf(s, of)) * rate);
		const frames = Math.round((s.out / rateOf(s, of)) * rate) - from;
		const skip = Math.max(0, (ends.get(s.lane) ?? 0) - start);
		if (frames <= skip) return [];
		ends.set(s.lane, start + frames);
		return [{ s, start, from, frames, skip }];
	});
}

/** The same for the iPhone's player (EditMixer.swift), fades in samples too. It adds up what plays at the same time. */
export const piecesOf = (e: Edit, of: SourceOf, rate: number) =>
	spotsOf(e, of, rate).map(({ s, start, from, frames, skip }) => ({ src: s.src, speed: s.speed, keepPitch: s.keepPitch, from: from + skip, frames: frames - skip, at: start + skip, gain: s.gain, fadeIn: s.fadeIn * rate, fadeOut: s.fadeOut * rate }));

const BLOCK = 1 << 18;
export interface RenderOptions {
	/** Another sample rate than the files' own (for an MP3). */
	rate?: number;
	/** Other samples than the files' own (a 16-bit WAV of 24-bit ones). */
	as?: Pick<Format, "bits" | "float">;
	/** Hears the loudest spot where the sound was worked out (1 = as loud as a file can be), at the end. */
	onPeak?: (peak: number) => void;
}
/**
 * The track as a WAV, in blocks. `samples` gives a whole file at another rate, or faster or slower (only asked for when
 * the files differ, or one doesn't play at its own speed).
 */
export async function* render(e: Edit, of: SourceOf, file: (id: string) => WavFile, samples: (id: string, rate: number, speed: number, keepPitch: boolean) => Promise<Float32Array[]>, o: RenderOptions = {}): AsyncGenerator<Uint8Array> {
	let { format: w, copy } = formatFor([...new Set(segmentsOf(e, of).map((s) => s.src))].map((id) => file(id).wav));
	if (e.clips.some((c) => !c.muted && speedOf(c) !== 1)) copy = false;
	if (o.rate && o.rate !== w.rate) [w, copy] = [{ ...w, rate: o.rate }, false];
	// Fewer bits: a trace of noise, or quiet endings turn into a rasp (what mastering calls dither).
	let dither = 0;
	if (o.as && (o.as.bits !== w.bits || o.as.float !== w.float)) {
		if (!o.as.float && o.as.bits < 24 && (w.float || w.bits > o.as.bits)) dither = 2 ** (1 - o.as.bits);
		[w, copy] = [{ ...w, ...o.as, frame: (w.channels * o.as.bits) / 8 }, false];
	}
	const { get, set } = codec(w);
	const size = w.bits / 8;
	const spots = spotsOf(e, of, w.rate);
	const total = spots.reduce((t, x) => Math.max(t, x.start + x.frames), 0);
	if (!total) throw new Error("There's nothing on the track.");
	yield wavHeader(w, total);

	let peak = 0;
	const put = (v: DataView, spot: number, x: number) => {
		const loud = Math.abs(x);
		if (loud > peak) peak = loud;
		// (Silence stays silent.)
		set(v, spot, dither && x ? x + (Math.random() - Math.random()) * dither : x);
	};
	const bytesAt = async (id: string, frame: number, n: number) => {
		const { wav, read } = file(id);
		const bytes = await read(wav.dataStart + frame * w.frame, wav.dataStart + (frame + n) * w.frame);
		if (bytes.length !== n * w.frame) throw new Error("The file couldn't be read to the end.");
		return bytes;
	};
	const empty = (frames: number) => new Uint8Array(frames * w.frame).fill(w.bits === 8 ? 128 : 0);

	for (let at = 0; at < total; ) {
		const now = spots.filter((x) => x.start + x.skip <= at && x.start + x.frames > at);
		// Up to where something begins or ends: until there, the same ones play.
		const n = Math.min(BLOCK, ...spots.flatMap((x) => [x.start + x.skip, x.start + x.frames]).filter((t) => t > at).map((t) => t - at));
		if (!now.length) yield empty(n);
		else if (now.length === 1) {
			// One by itself is copied as it is, wherever nothing changes it.
			const { s, start, from, frames } = now[0]!;
			const f = at - start;
			const plain = s.gain === 1 && f >= Math.ceil(s.fadeIn * w.rate) && f + n <= Math.floor(frames - s.fadeOut * w.rate);
			const source = copy ? null : await samples(s.src, w.rate, s.speed, s.keepPitch);
			let bytes = copy ? await bytesAt(s.src, from + f, n) : new Uint8Array(n * w.frame);
			if (!copy || !plain) {
				if (copy) bytes = bytes.slice();
				const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
				for (let i = 0; i < n; i++) {
					const level = plain ? 1 : levelAt(s, (f + i) / w.rate);
					if (copy && level === 1) continue;
					for (let c = 0; c < w.channels; c++) {
						const spot = i * w.frame + c * size;
						const x = source ? ((source[c] ?? source[0]!)[from + f + i] ?? 0) : get(v, spot);
						put(v, spot, x * level);
					}
				}
			}
			yield bytes;
		} else {
			const sum = new Float64Array(n * w.channels);
			for (const { s, start, from } of now) {
				const f = at - start;
				const source = copy ? null : await samples(s.src, w.rate, s.speed, s.keepPitch);
				const bytes = copy ? await bytesAt(s.src, from + f, n) : null;
				const v = bytes && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
				for (let i = 0; i < n; i++) {
					const level = levelAt(s, (f + i) / w.rate);
					for (let c = 0; c < w.channels; c++) sum[i * w.channels + c]! += level * (v ? get(v, i * w.frame + c * size) : ((source![c] ?? source![0]!)[from + f + i] ?? 0));
				}
			}
			const bytes = new Uint8Array(n * w.frame);
			const v = new DataView(bytes.buffer);
			for (let i = 0; i < sum.length; i++) put(v, i * size, sum[i]!);
			yield bytes;
		}
		at += n;
	}
	if ((total * w.frame) & 1) yield new Uint8Array(1);
	// What a file with decimals holds can go over: nothing is lost there.
	o.onPeak?.(w.float ? 0 : peak);
}

// ---------------------------------------------------------------- bars of the result

/** The bars and sections of the track. The count only goes on if every clip falls in with the first one's bars. */
export function barsOf(e: Edit, of: SourceOf): BarInfo | null {
	const all = e.clips.filter((c) => !c.muted);
	// Clips are in the order of their layers, and what's on top (a vocal, a sound) doesn't say where the bars are.
	const heard = all.filter((c) => laneOf(c) === laneOf(all[0]!));
	if (!heard.length) return null;
	const cuts = heard.map((c) => {
		const { rate, timed } = of(c.src);
		return { c, bars: barsAt(cutBars(timed, c.in / rate, c.out / rate), speedOf(c)) };
	});
	const markers = tidyMarkers(cuts.flatMap(({ c, bars }) => (bars?.markers ?? []).map((m) => ({ ...m, atMs: Math.round((m.atMs + c.at * 1000) * 100) / 100 }))));
	const grid = ({ c, bars }: (typeof cuts)[number]) => (bars?.bpm && bars.startMs != null ? { bpm: bars.bpm, beats: bars.beats, start: c.at + bars.startMs / 1000 } : null);
	const first = grid(cuts[0]!);
	if (first) {
		const bar = (first.beats * 60) / first.bpm;
		const fits = cuts.every((x) => {
			const g = grid(x);
			if (!g || Math.abs(g.bpm - first.bpm) > 0.01 || g.beats !== first.beats) return false;
			const off = (g.start - first.start) / bar;
			return Math.abs(off - Math.round(off)) * bar < 0.03;
		});
		if (fits) return { ...NO_BARS, bpm: first.bpm, beats: first.beats, startMs: Math.round(first.start * 1e5) / 100, markers, manual: true };
	}
	return markers.length ? { ...NO_BARS, markers, manual: true } : null;
}

/** The same bars when they go by faster. */
export const barsAt = (b: BarInfo | null, speed: number): BarInfo | null =>
	b && speed !== 1 ? { ...b, bpm: b.bpm && Math.round(b.bpm * speed * 1e4) / 1e4, startMs: b.startMs == null ? b.startMs : b.startMs / speed, markers: b.markers.map((m) => ({ ...m, atMs: m.atMs / speed })) } : b;

/** One clip by itself, starting at 0. */
export const alone = ({ lane: _, ...c }: Clip): Edit => ({ clips: [{ ...c, at: 0, muted: false }], joined: true, sources: [c.src] });

/** What each clip is called when saved on its own: its name, its section, or a number. No two the same. */
export function clipNames(clips: Clip[], title: string, of: SourceOf): string[] {
	const used = new Set<string>();
	return clips.map((c, i) => {
		const s = of(c.src);
		const section = (s.timed?.bars?.markers ?? []).find((m) => m.name && Math.abs(m.atMs / 1000 - c.in / s.rate) < 0.05)?.name;
		const base = c.name?.trim() || (section ? `${title} ${section}` : `${title} ${i + 1}`);
		let name = base;
		for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
		used.add(name.toLowerCase());
		return name;
	});
}
