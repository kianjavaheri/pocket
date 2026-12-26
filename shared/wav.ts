// Cutting WAV files without changing the sound: the bytes between two points are copied as they are,
// at the file's own quality. Only the cut edges get a very short fade, so they don't click.

import { barStart, gridOf, NO_BARS, tempoOf, tidyMarkers } from "./bars";
import type { BarInfo, TrackVersion } from "./types";

export type ReadBytes = (start: number, end: number) => Promise<Uint8Array>;

/** How the sound in a WAV is stored, and where. */
export interface Wav {
	rate: number;
	channels: number;
	bits: number;
	float: boolean;
	/** Bytes per moment (all channels). */
	frame: number;
	dataStart: number;
	frames: number;
}

/** A WAV that can be read bit by bit. */
export interface WavFile {
	wav: Wav;
	read: ReadBytes;
}

const FADE = 0.003;
const BLOCK = 4 * 1024 * 1024;
export const MAX_WAV_BYTES = 0xffffffff - 1024;

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const secondsOf = (w: Wav) => w.frames / w.rate;

/** Null when it isn't a WAV, or stores sound in a way that can't be cut (compressed ones). */
export async function readWav(size: number, read: ReadBytes): Promise<Wav | null> {
	const head = await read(0, Math.min(size, 12));
	if (head.length < 12 || !["RIFF", "RF64", "BW64"].includes(ascii(head, 0, 4)) || ascii(head, 8, 4) !== "WAVE") return null;
	let fmt: Pick<Wav, "rate" | "channels" | "bits" | "float" | "frame"> | null = null;
	let big = 0;
	let at = 12;
	for (let i = 0; i < 100 && at + 8 <= size; i++) {
		const h = await read(at, Math.min(size, at + 8 + 40));
		if (h.length < 8) return null;
		const v = viewOf(h);
		const id = ascii(h, 0, 4);
		let len = v.getUint32(4, true);
		if (id === "ds64" && h.length >= 24) big = v.getUint32(20, true) * 2 ** 32 + v.getUint32(16, true);
		if (id === "fmt " && h.length >= 24) {
			let kind = v.getUint16(8, true);
			// "Extensible": the real kind is further on.
			if (kind === 0xfffe && len >= 26 && h.length >= 34) kind = v.getUint16(32, true);
			const channels = v.getUint16(10, true);
			const bits = v.getUint16(22, true);
			const ok = (kind === 1 && [8, 16, 24, 32].includes(bits)) || (kind === 3 && [32, 64].includes(bits));
			const frame = (channels * bits) / 8;
			if (!ok || !channels || v.getUint16(20, true) !== frame || !v.getUint32(12, true)) return null;
			fmt = { rate: v.getUint32(12, true), channels, bits, float: kind === 3, frame };
		}
		if (id === "data") {
			if (!fmt) return null;
			if (len === 0xffffffff && big) len = big;
			// A render that was cut off says more than there is.
			return { ...fmt, dataStart: at + 8, frames: Math.floor(Math.min(len, size - at - 8) / fmt.frame) };
		}
		at += 8 + len + (len & 1);
	}
	return null;
}

export function wavHeader(w: Pick<Wav, "rate" | "channels" | "bits" | "float" | "frame">, frames: number): Uint8Array<ArrayBuffer> {
	const bytes = frames * w.frame;
	if (bytes > MAX_WAV_BYTES) throw new Error("That's too long for one WAV file.");
	const b = new Uint8Array(44);
	const v = viewOf(b);
	const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
	put(0, "RIFF");
	v.setUint32(4, 36 + bytes + (bytes & 1), true);
	put(8, "WAVEfmt ");
	v.setUint32(16, 16, true);
	v.setUint16(20, w.float ? 3 : 1, true);
	v.setUint16(22, w.channels, true);
	v.setUint32(24, w.rate, true);
	v.setUint32(28, w.rate * w.frame, true);
	v.setUint16(32, w.frame, true);
	v.setUint16(34, w.bits, true);
	put(36, "data");
	v.setUint32(40, bytes, true);
	return b;
}

/** Reads and writes one number of a sample, -1..1. */
function codec(w: Pick<Wav, "bits" | "float">) {
	const { bits, float } = w;
	if (float) return bits === 64
		? { get: (v: DataView, at: number) => v.getFloat64(at, true), set: (v: DataView, at: number, x: number) => v.setFloat64(at, x, true) }
		: { get: (v: DataView, at: number) => v.getFloat32(at, true), set: (v: DataView, at: number, x: number) => v.setFloat32(at, x, true) };
	const top = 2 ** (bits - 1);
	const int = (x: number) => Math.max(-top, Math.min(top - 1, Math.round(x * top)));
	if (bits === 8) return { get: (v: DataView, at: number) => (v.getUint8(at) - 128) / 128, set: (v: DataView, at: number, x: number) => v.setUint8(at, int(x) + 128) };
	if (bits === 16) return { get: (v: DataView, at: number) => v.getInt16(at, true) / top, set: (v: DataView, at: number, x: number) => v.setInt16(at, int(x), true) };
	if (bits === 32) return { get: (v: DataView, at: number) => v.getInt32(at, true) / top, set: (v: DataView, at: number, x: number) => v.setInt32(at, int(x), true) };
	return {
		get: (v: DataView, at: number) => (v.getUint8(at) | (v.getUint8(at + 1) << 8) | (v.getInt8(at + 2) << 16)) / top,
		set: (v: DataView, at: number, x: number) => {
			const n = int(x);
			v.setUint8(at, n & 255);
			v.setUint8(at + 1, (n >> 8) & 255);
			v.setInt8(at + 2, n >> 16);
		},
	};
}

/** Channels of -1..1 as the bytes of a WAV's sound. */
export function encode(channels: Float32Array[], bits: 16 | 24, from = 0, to = channels[0]!.length): Uint8Array<ArrayBuffer> {
	const size = bits / 8;
	const out = new Uint8Array((to - from) * channels.length * size);
	const v = viewOf(out);
	const { set } = codec({ bits, float: false });
	let at = 0;
	for (let i = from; i < to; i++) for (const c of channels) {
		set(v, at, c[i]!);
		at += size;
	}
	return out;
}

/** A new WAV of everything between two moments (seconds), in blocks. */
export async function* cut(file: WavFile, start: number, end: number): AsyncGenerator<Uint8Array> {
	const { wav: w, read } = file;
	const a = Math.max(0, Math.min(w.frames, Math.round(start * w.rate)));
	const b = Math.max(a, Math.min(w.frames, Math.round(end * w.rate)));
	if (b === a) throw new Error("There's nothing between those points.");
	yield wavHeader(w, b - a);
	const { get, set } = codec(w);
	const size = w.bits / 8;
	const fade = Math.min(Math.round(FADE * w.rate), Math.floor((b - a) / 2));
	// The file's own beginning and end are left exactly as they are.
	const [fadeIn, fadeOut] = [a > 0 ? fade : 0, b < w.frames ? fade : 0];
	const step = Math.max(1, Math.floor(BLOCK / w.frame));
	for (let f = a; f < b; f += step) {
		const n = Math.min(step, b - f);
		let bytes = await read(w.dataStart + f * w.frame, w.dataStart + (f + n) * w.frame);
		if (bytes.length !== n * w.frame) throw new Error("The file couldn't be read to the end.");
		const inEnd = Math.min(n, a + fadeIn - f);
		const outStart = Math.max(0, b - fadeOut - f);
		if (inEnd > 0 || outStart < n) {
			bytes = bytes.slice();
			const v = viewOf(bytes);
			const scale = (i: number, by: number) => {
				for (let c = 0; c < w.channels; c++) set(v, i * w.frame + c * size, get(v, i * w.frame + c * size) * by);
			};
			for (let i = 0; i < inEnd; i++) scale(i, (f + i - a) / fadeIn);
			for (let i = outStart; i < n; i++) scale(i, (b - 1 - f - i) / fadeOut);
		}
		yield bytes;
	}
	if (((b - a) * w.frame) & 1) yield new Uint8Array(1);
}

/** Quieter than this counts as silence. A reverb tail stays: it's cut only once you couldn't hear it. */
const SILENCE_DB = -60;
/** Room left around the sound, so the first hit isn't clipped. */
const ROOM = 0.01;

/** Where the sound starts and ends, in seconds. Null when there's none. */
export async function findSound(file: WavFile, db = SILENCE_DB): Promise<{ start: number; end: number } | null> {
	const { wav: w, read } = file;
	const { get } = codec(w);
	const size = w.bits / 8;
	const level = 10 ** (db / 20);
	const step = Math.max(1, Math.floor(BLOCK / 4 / w.frame));
	const loud = (v: DataView, i: number) => {
		for (let c = 0; c < w.channels; c++) if (Math.abs(get(v, i * w.frame + c * size)) > level) return true;
		return false;
	};
	const load = async (f: number, n: number) => viewOf(await read(w.dataStart + f * w.frame, w.dataStart + (f + n) * w.frame));
	let first = -1;
	for (let f = 0; f < w.frames && first < 0; f += step) {
		const n = Math.min(step, w.frames - f);
		const v = await load(f, n);
		for (let i = 0; i < n; i++) if (loud(v, i)) {
			first = f + i;
			break;
		}
	}
	if (first < 0) return null;
	let last = first;
	for (let end = w.frames; end > first; end -= step) {
		const f = Math.max(first, end - step);
		const v = await load(f, end - f);
		let i = end - f - 1;
		while (i >= 0 && !loud(v, i)) i--;
		if (i >= 0) {
			last = f + i;
			break;
		}
	}
	return { start: Math.max(0, first / w.rate - ROOM), end: Math.min(secondsOf(w), (last + 1) / w.rate + ROOM) };
}

/** The bars and sections of a piece of a version. Counts from 1 again at the first whole bar in it. */
export function cutBars(v: Pick<TrackVersion, "bpm" | "bpmManual" | "bars"> | null | undefined, start: number, end: number): BarInfo | null {
	if (!v) return null;
	const grid = gridOf(v);
	const bpm = grid || v.bpmManual ? tempoOf(v) : (v.bars?.bpm ?? null);
	const markers = tidyMarkers(
		(v.bars?.markers ?? [])
			.map((m) => ({ ...m, atMs: m.atMs - start * 1000 }))
			.filter((m) => m.atMs > -30 && m.atMs < (end - start) * 1000 - 30)
			.map((m) => ({ ...m, atMs: Math.max(0, m.atMs) })),
	);
	if (!bpm && !markers.length) return null;
	let startMs: number | null = null;
	if (grid) {
		const skip = start > 0 ? Math.max(0, Math.ceil((start - grid.start - 0.03) / grid.bar)) : 0;
		startMs = Math.round((barStart(grid, skip + 1) - start) * 1e5) / 100;
		if (Math.abs(startMs) < 1) startMs = 0;
	}
	return { ...NO_BARS, bpm, beats: v.bars?.beats ?? NO_BARS.beats, startMs, markers, manual: true };
}
