// Finds the sound in a video (.mp4, .mov, .m4a) without reading the picture: only the small table that
// says where each bit of sound is, then those bits. A two-hour recording needn't fit in memory.

import type { ReadBytes } from "./wav";

export type AudioTrack = {
	rate: number;
	channels: number;
	/** Stretches of the file holding its sound, in order. */
	pieces: { at: number; bytes: number }[];
	/** In seconds, as the file says. */
	duration: number;
} & (
	| { kind: "aac"; /** Sizes of the frames, across all pieces. */ frames: Uint32Array; object: number; rateIndex: number }
	| { kind: "pcm"; bits: number; float: boolean; bigEndian: boolean }
);

const MAX_TABLE = 128 * 1024 * 1024;
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

interface Box {
	type: string;
	start: number;
	end: number;
}
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const typeAt = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
const u64 = (v: DataView, at: number) => v.getUint32(at) * 2 ** 32 + v.getUint32(at + 4);

function boxes(v: DataView, start: number, end: number): Box[] {
	const out: Box[] = [];
	for (let at = start; at + 8 <= end; ) {
		let len = v.getUint32(at);
		let head = 8;
		if (len === 1 && at + 16 <= end) {
			len = u64(v, at + 8);
			head = 16;
		} else if (len === 0) len = end - at;
		if (len < head || at + len > end) break;
		out.push({ type: typeAt(v, at + 4), start: at + head, end: at + len });
		at += len;
	}
	return out;
}

/** "none": a video with no sound in it. Null: not a file this can take apart (another way may still work). */
export async function readAudioTrack(size: number, read: ReadBytes): Promise<AudioTrack | "none" | null> {
	let table: Uint8Array | null = null;
	let known = false;
	for (let at = 0, i = 0; at + 8 <= size && i < 1000; i++) {
		const h = viewOf(await read(at, Math.min(size, at + 16)));
		if (h.byteLength < 8) break;
		let len = h.getUint32(0);
		const type = typeAt(h, 4);
		if (i === 0) known = ["ftyp", "moov", "wide", "mdat", "free", "skip"].includes(type);
		if (!known) return null;
		if (len === 1 && h.byteLength >= 16) len = u64(h, 8);
		else if (len === 0) len = size - at;
		if (len < 8) break;
		if (type === "moov") {
			if (len > MAX_TABLE) return null;
			table = await read(at, Math.min(size, at + len));
			break;
		}
		at += len;
	}
	if (!table) return null;
	const v = viewOf(table);
	const moov = boxes(v, 0, table.length)[0];
	if (!moov) return null;
	const top = boxes(v, moov.start, moov.end);
	// Recorded in fragments: the table doesn't say where the sound is.
	if (top.some((b) => b.type === "mvex")) return null;
	let sound = false;
	for (const trak of top.filter((b) => b.type === "trak")) {
		const inside = (from: Box | undefined, type: string) => from && boxes(v, from.start, from.end).find((b) => b.type === type);
		const mdia = inside(trak, "mdia");
		const hdlr = inside(mdia, "hdlr");
		if (!hdlr || typeAt(v, hdlr.start + 8) !== "soun") continue;
		sound = true;
		const mdhd = inside(mdia, "mdhd");
		const stbl = inside(inside(mdia, "minf"), "stbl");
		if (!mdhd || !stbl) continue;
		const track = readTrack(v, mdhd, boxes(v, stbl.start, stbl.end));
		// The first one that can be read: iPhones add a second, spatial one.
		if (track) return track;
	}
	return sound ? null : "none";
}

function readTrack(v: DataView, mdhd: Box, stbl: Box[]): AudioTrack | null {
	const box = (type: string) => stbl.find((b) => b.type === type);
	const [stsd, stsz, stsc] = [box("stsd"), box("stsz"), box("stsc")];
	const offsets = box("stco") ?? box("co64");
	if (!stsd || !stsz || !stsc || !offsets) return null;
	const long = v.getUint8(mdhd.start) === 1;
	const duration = long ? u64(v, mdhd.start + 24) / v.getUint32(mdhd.start + 20) : v.getUint32(mdhd.start + 16) / v.getUint32(mdhd.start + 12);

	const entry = boxes(v, stsd.start + 8, stsd.end)[0];
	if (!entry) return null;
	const e = entry.start;
	const version = v.getUint16(e + 8);
	let channels = v.getUint16(e + 16);
	let bits = v.getUint16(e + 18);
	let rate = v.getUint32(e + 24) / 65536;
	let flags = 0;
	if (version === 2) {
		rate = v.getFloat64(e + 32);
		channels = v.getUint32(e + 40);
		bits = v.getUint32(e + 48);
		flags = v.getUint32(e + 52);
	}
	const extra = boxes(v, e + (version === 2 ? 64 : version === 1 ? 44 : 28), entry.end);
	// QuickTime tucks these one level deeper.
	const wave = extra.find((b) => b.type === "wave");
	const all = wave ? [...extra, ...boxes(v, wave.start, wave.end)] : extra;

	const chunkCount = v.getUint32(offsets.start + 4);
	const wide = offsets.type === "co64";
	const chunkAt = (i: number) => (wide ? u64(v, offsets.start + 8 + i * 8) : v.getUint32(offsets.start + 8 + i * 4));
	const runs = v.getUint32(stsc.start + 4);
	/** Samples in each chunk, in order. */
	const perChunk = function* () {
		for (let r = 0; r < runs; r++) {
			const at = stsc.start + 8 + r * 12;
			const last = r + 1 < runs ? v.getUint32(at + 12) - 1 : chunkCount;
			for (let c = v.getUint32(at); c <= last; c++) yield { at: chunkAt(c - 1), samples: v.getUint32(at + 4) };
		}
	};
	const same = v.getUint32(stsz.start + 4);
	const count = v.getUint32(stsz.start + 8);

	if (entry.type === "mp4a") {
		const esds = all.find((b) => b.type === "esds");
		const config = esds && aacConfig(v, esds);
		if (!config) return null;
		const frames = new Uint32Array(count);
		for (let i = 0; i < count; i++) frames[i] = same || v.getUint32(stsz.start + 12 + i * 4);
		const pieces: AudioTrack["pieces"] = [];
		let n = 0;
		for (const c of perChunk()) {
			let bytes = 0;
			for (let i = 0; i < c.samples && n < count; i++) bytes += frames[n++]!;
			if (bytes) pieces.push({ at: c.at, bytes });
		}
		return { kind: "aac", rate: config.rate, channels: config.channels || channels, object: config.object, rateIndex: config.rateIndex, frames, pieces, duration };
	}

	const kinds: Record<string, { bits: number; float?: boolean; big?: boolean }> = {
		sowt: { bits: 16 },
		twos: { bits, big: true },
		in24: { bits: 24, big: true },
		in32: { bits: 32, big: true },
		fl32: { bits: 32, float: true, big: true },
		fl64: { bits: 64, float: true, big: true },
		lpcm: { bits, float: !!(flags & 1), big: !!(flags & 2) },
		ipcm: { bits },
	};
	const pcm = kinds[entry.type];
	if (!pcm || ![16, 24, 32, 64].includes(pcm.bits) || !channels || !rate) return null;
	// "enda" 1: the other way round after all. New-style ones say it in "pcmC".
	const enda = all.find((b) => b.type === "enda");
	const pcmC = all.find((b) => b.type === "pcmC");
	if (pcmC) pcm.bits = v.getUint8(pcmC.start + 5);
	const bigEndian = pcmC ? !(v.getUint8(pcmC.start + 4) & 1) : enda ? v.getUint16(enda.start) === 0 : !!pcm.big;
	const frame = (channels * pcm.bits) / 8;
	const pieces: AudioTrack["pieces"] = [];
	for (const c of perChunk()) pieces.push({ at: c.at, bytes: c.samples * frame });
	return { kind: "pcm", rate: Math.round(rate), channels, bits: pcm.bits, float: !!pcm.float, bigEndian, pieces, duration };
}

/** What AAC needs to be told to a decoder, out of the "esds" box. */
function aacConfig(v: DataView, esds: Box): { object: number; rateIndex: number; rate: number; channels: number } | null {
	let at = esds.start + 4;
	const next = (): { tag: number; len: number } => {
		const tag = v.getUint8(at++);
		let len = 0;
		for (let i = 0; i < 4; i++) {
			const b = v.getUint8(at++);
			len = (len << 7) | (b & 127);
			if (!(b & 128)) break;
		}
		return { tag, len };
	};
	while (at + 2 < esds.end) {
		const { tag, len } = next();
		if (tag === 3) {
			const flags = v.getUint8(at + 2);
			at += 3 + (flags & 128 ? 2 : 0) + (flags & 32 ? 2 : 0);
			if (flags & 64) at += 1 + v.getUint8(at);
		} else if (tag === 4) {
			// Anything else here is MP3 or a surround format.
			if (v.getUint8(at) !== 0x40) return null;
			at += 13;
		} else if (tag === 5) {
			if (len < 2) return null;
			let bit = at * 8;
			const take = (n: number) => {
				let x = 0;
				for (let i = 0; i < n; i++, bit++) x = x * 2 + ((v.getUint8(bit >> 3) >> (7 - (bit & 7))) & 1);
				return x;
			};
			let object = take(5);
			const rateIndex = take(4);
			const channels = take(4);
			let rate = RATES[rateIndex];
			// High-efficiency AAC: half the rate, and the decoder doubles it.
			if (object === 5 || object === 29) {
				rate = RATES[take(4)];
				object = take(5);
			}
			return object >= 1 && object <= 4 && rate && rateIndex < RATES.length ? { object, rateIndex, rate, channels } : null;
		} else at += len;
	}
	return null;
}

/** The sound of an AAC track as a plain .aac file, which every decoder reads. */
export async function* aacFile(t: AudioTrack & { kind: "aac" }, read: ReadBytes): AsyncGenerator<Uint8Array> {
	let n = 0;
	for (const p of t.pieces) {
		const src = await read(p.at, p.at + p.bytes);
		if (src.length !== p.bytes) throw new Error("The video couldn't be read to the end.");
		let count = 0;
		for (let left = p.bytes; left > 0 && n + count < t.frames.length; count++) left -= t.frames[n + count]!;
		const out = new Uint8Array(p.bytes + count * 7);
		let [from, to] = [0, 0];
		for (let i = 0; i < count; i++) {
			const size = t.frames[n++]!;
			const len = size + 7;
			out.set([0xff, 0xf1, ((t.object - 1) << 6) | (t.rateIndex << 2) | (t.channels >> 2), ((t.channels & 3) << 6) | (len >> 11), (len >> 3) & 255, ((len & 7) << 5) | 31, 0xfc], to);
			out.set(src.subarray(from, from + size), to + 7);
			from += size;
			to += len;
		}
		yield out;
	}
}

/** The sound of an uncompressed track, in the byte order WAV uses. */
export async function* pcmBytes(t: AudioTrack & { kind: "pcm" }, read: ReadBytes): AsyncGenerator<Uint8Array> {
	const size = t.bits / 8;
	for (const p of t.pieces) {
		const b = (await read(p.at, p.at + p.bytes)).slice();
		if (b.length !== p.bytes) throw new Error("The video couldn't be read to the end.");
		if (t.bigEndian) for (let i = 0; i + size <= b.length; i += size) b.subarray(i, i + size).reverse();
		yield b;
	}
}
