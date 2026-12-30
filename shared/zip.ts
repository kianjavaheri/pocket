// Zip files, written as they go. Nothing is squeezed (sound hardly gets smaller), so each file goes in as it is.

const TABLES = (() => {
	const t = Array.from({ length: 8 }, () => new Uint32Array(256));
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[0]![i] = c >>> 0;
	}
	for (let i = 0; i < 256; i++) for (let k = 1; k < 8; k++) t[k]![i] = (t[0]![t[k - 1]![i]! & 255]! ^ (t[k - 1]![i]! >>> 8)) >>> 0;
	return t;
})();

/** Goes on from `crc` (0 to begin with), eight bytes at a time. */
export function crc32(bytes: Uint8Array, crc = 0): number {
	const [a, b, c, d, e, f, g, h] = TABLES as [Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array];
	let x = ~crc;
	let i = 0;
	for (const end = bytes.length - 7; i < end; i += 8) {
		x ^= bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24);
		x = h[x & 255]! ^ g[(x >>> 8) & 255]! ^ f[(x >>> 16) & 255]! ^ e[x >>> 24]! ^ d[bytes[i + 4]!]! ^ c[bytes[i + 5]!]! ^ b[bytes[i + 6]!]! ^ a[bytes[i + 7]!]!;
	}
	for (; i < bytes.length; i++) x = a[(x ^ bytes[i]!) & 255]! ^ (x >>> 8);
	return ~x >>> 0;
}

const MAX32 = 0xffffffff;
const UTF8 = 1 << 11;

function record(size: number, write: (v: DataView) => void, ...tail: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(size + tail.reduce((n, t) => n + t.length, 0));
	write(new DataView(out.buffer));
	let at = size;
	for (const t of tail) {
		out.set(t, at);
		at += t.length;
	}
	return out;
}
const big = (v: DataView, at: number, n: number) => v.setBigUint64(at, BigInt(n), true);

/** Zip times are local and count from 1980, in steps of two seconds. */
function dosTime(ms: number): [time: number, date: number] {
	const d = new Date(ms);
	if (!(d.getFullYear() >= 1980 && d.getFullYear() < 2108)) return [0, 33];
	return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

/** Gives what goes in front of each file, and at the very end. Files over 4 GB, or a zip over 4 GB, are fine. */
export class ZipWriter {
	private at = 0;
	private list: Uint8Array[] = [];

	/** `name`: with "/" between folders. The file's bytes have to follow right after this. */
	file(name: string, size: number, crc: number, date: number): Uint8Array {
		const bytes = new TextEncoder().encode(name);
		const [time, day] = dosTime(date);
		const start = this.at;
		const long = size >= MAX32;
		const extra = long
			? record(20, (v) => {
					v.setUint16(0, 1, true);
					v.setUint16(2, 16, true);
					big(v, 4, size);
					big(v, 12, size);
				})
			: new Uint8Array(0);
		const head = record(
			30,
			(v) => {
				v.setUint32(0, 0x04034b50, true);
				v.setUint16(4, long ? 45 : 20, true);
				v.setUint16(6, UTF8, true);
				v.setUint16(10, time, true);
				v.setUint16(12, day, true);
				v.setUint32(14, crc, true);
				v.setUint32(18, long ? MAX32 : size, true);
				v.setUint32(22, long ? MAX32 : size, true);
				v.setUint16(26, bytes.length, true);
				v.setUint16(28, extra.length, true);
			},
			bytes,
			extra,
		);
		const far = start >= MAX32;
		const wide = long || far;
		const more = wide
			? record(4 + (long ? 16 : 0) + (far ? 8 : 0), (v) => {
					v.setUint16(0, 1, true);
					v.setUint16(2, (long ? 16 : 0) + (far ? 8 : 0), true);
					if (long) {
						big(v, 4, size);
						big(v, 12, size);
					}
					if (far) big(v, long ? 20 : 4, start);
				})
			: new Uint8Array(0);
		this.list.push(
			record(
				46,
				(v) => {
					v.setUint32(0, 0x02014b50, true);
					v.setUint16(4, wide ? 45 : 20, true);
					v.setUint16(6, wide ? 45 : 20, true);
					v.setUint16(8, UTF8, true);
					v.setUint16(12, time, true);
					v.setUint16(14, day, true);
					v.setUint32(16, crc, true);
					v.setUint32(20, long ? MAX32 : size, true);
					v.setUint32(24, long ? MAX32 : size, true);
					v.setUint16(28, bytes.length, true);
					v.setUint16(30, more.length, true);
					v.setUint32(42, far ? MAX32 : start, true);
				},
				bytes,
				more,
			),
		);
		this.at += head.length + size;
		return head;
	}

	end(): Uint8Array {
		const size = this.list.reduce((n, x) => n + x.length, 0);
		const n = this.list.length;
		const start = this.at;
		const wide = start >= MAX32 || size >= MAX32 || n >= 0xffff;
		const long = wide
			? record(76, (v) => {
					v.setUint32(0, 0x06064b50, true);
					big(v, 4, 44);
					v.setUint16(12, 45, true);
					v.setUint16(14, 45, true);
					big(v, 24, n);
					big(v, 32, n);
					big(v, 40, size);
					big(v, 48, start);
					v.setUint32(56, 0x07064b50, true);
					big(v, 64, start + size);
					v.setUint32(72, 1, true);
				})
			: new Uint8Array(0);
		const tail = record(22, (v) => {
			v.setUint32(0, 0x06054b50, true);
			v.setUint16(8, Math.min(n, 0xffff), true);
			v.setUint16(10, Math.min(n, 0xffff), true);
			v.setUint32(12, Math.min(size, MAX32), true);
			v.setUint32(16, Math.min(start, MAX32), true);
		});
		return record(0, () => {}, ...this.list, long, tail);
	}
}

// ---------------------------------------------------------------- names

/** A name every computer takes, Windows included. */
export function safeName(name: string, max = 120): string {
	const s = name
		// eslint-disable-next-line no-control-regex
		.replace(/[/\\:*?"<>|\u0000-\u001f]/g, "_")
		.replace(/\s+/g, " ")
		.trim();
	const cut = [...s].slice(0, max).join("").replace(/[. ]+$/, "");
	return !cut || /^\.+$/.test(cut) ? "Untitled" : /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cut) ? `_${cut}` : cut;
}

/** Hands out paths, never the same twice (capitals don't count: most disks don't tell them apart). */
export function namer(taken: Iterable<string> = []) {
	const used = new Set([...taken].map((x) => x.normalize("NFC").toLowerCase()));
	return (path: string, ext = ""): string => {
		for (let n = 1; ; n++) {
			const p = `${path}${n === 1 ? "" : ` (${n})`}${ext}`;
			const key = p.normalize("NFC").toLowerCase();
			if (used.has(key)) continue;
			used.add(key);
			return p;
		}
	};
}

export const extOf = (filename: string): string => filename.match(/\.[a-z0-9]{1,5}$/i)?.[0].toLowerCase() ?? "";
