// Song details written into downloaded files, so a car stereo, Finder or another music app shows the
// title, artist and cover the owner set in Pocket. MP3 gets an ID3v2.3 tag up front; WAV gets an
// "id3 " chunk plus a LIST/INFO chunk at the end. Other formats are served as they are.
//
// The audio itself is never copied or re-encoded: the response is the new header bytes followed by
// the stored object streamed straight from R2.

export interface SongTags {
	title: string;
	artist: string | null;
	album: string | null;
	genre: string | null;
	year: number | null;
	cover: { mime: "image/jpeg" | "image/png"; data: Uint8Array } | null;
}

/** Everything is small except the audio; a WAV header or tail bigger than this is unusual enough to leave alone. */
const HEAD_BYTES = 256 * 1024;
const TAIL_BYTES = 4 * 1024 * 1024;

const ascii = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

const u32be = (n: number) => Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const u32le = (n: number) => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
const syncsafe = (n: number) => Uint8Array.of((n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127);
const readLe = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

// ---------------------------------------------------------------- ID3v2.3

/** Latin-1 when it fits (every reader handles it), else UTF-16 with a BOM. */
function id3Text(s: string): Uint8Array {
	if (/^[\x00-\xff]*$/.test(s)) return concat([Uint8Array.of(0), Uint8Array.from(s, (ch) => ch.charCodeAt(0))]);
	const out = new Uint8Array(3 + s.length * 2);
	out.set([1, 0xff, 0xfe]);
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		out[3 + i * 2] = c & 255;
		out[4 + i * 2] = c >>> 8;
	}
	return out;
}

const frame = (id: string, body: Uint8Array) => concat([ascii(id), u32be(body.length), Uint8Array.of(0, 0), body]);

export function id3v2(tags: SongTags): Uint8Array {
	const frames: Uint8Array[] = [frame("TIT2", id3Text(tags.title))];
	if (tags.artist) frames.push(frame("TPE1", id3Text(tags.artist)));
	if (tags.album) frames.push(frame("TALB", id3Text(tags.album)));
	if (tags.genre) frames.push(frame("TCON", id3Text(tags.genre)));
	if (tags.year) frames.push(frame("TYER", id3Text(String(tags.year))));
	if (tags.cover) {
		// Encoding, MIME, picture type 3 (front cover), empty description, image.
		frames.push(frame("APIC", concat([Uint8Array.of(0), ascii(tags.cover.mime), Uint8Array.of(0, 3, 0), tags.cover.data])));
	}
	const body = concat(frames);
	return concat([ascii("ID3"), Uint8Array.of(3, 0, 0), syncsafe(body.length), body]);
}

/** Length of the ID3v2 tag(s) at the start of an MP3, so the old one can be skipped. */
export function id3Length(head: Uint8Array): number {
	let at = 0;
	while (at + 10 <= head.length && head[at] === 0x49 && head[at + 1] === 0x44 && head[at + 2] === 0x33) {
		const size = ((head[at + 6]! & 127) << 21) | ((head[at + 7]! & 127) << 14) | ((head[at + 8]! & 127) << 7) | (head[at + 9]! & 127);
		const footer = head[at + 5]! & 0x10 ? 10 : 0;
		at += 10 + size + footer;
	}
	return at;
}

// ---------------------------------------------------------------- WAV

const chunk = (id: string, body: Uint8Array) => concat([ascii(id), u32le(body.length), body, body.length % 2 ? Uint8Array.of(0) : new Uint8Array(0)]);

function infoList(tags: SongTags): Uint8Array {
	const field = (id: string, value: string | number | null) => (value ? [chunk(id, concat([utf8(String(value)), Uint8Array.of(0)]))] : []);
	return chunk(
		"LIST",
		concat([
			ascii("INFO"),
			...field("INAM", tags.title),
			...field("IART", tags.artist),
			...field("IPRD", tags.album),
			...field("IGNR", tags.genre),
			...field("ICRD", tags.year),
		]),
	);
}

interface Chunk {
	id: string;
	start: number;
	/** Header + body + pad byte. */
	length: number;
	listType?: string;
}

/** Chunks laid end to end in `bytes` (which starts at file offset `base`); stops at "data" or the end of the buffer. */
function walk(bytes: Uint8Array, base: number, from: number): { chunks: Chunk[]; data?: { start: number; size: number } } {
	const chunks: Chunk[] = [];
	let at = from;
	while (at + 8 <= bytes.length) {
		const id = fourcc(bytes, at);
		const size = readLe(bytes, at + 4);
		if (id === "data") return { chunks, data: { start: base + at, size } };
		const length = 8 + size + (size % 2);
		chunks.push({ id, start: base + at, length, listType: id === "LIST" && at + 12 <= bytes.length ? fourcc(bytes, at + 8) : undefined });
		at += length;
	}
	return { chunks };
}

/** Old tags would contradict the new ones; everything else (fmt, bext, smpl, cue…) is kept as is. */
const isOldTag = (c: Chunk) => c.id === "id3 " || c.id === "ID3 " || (c.id === "LIST" && c.listType === "INFO");

// ---------------------------------------------------------------- serving

type Piece = Uint8Array | { offset: number; length: number };

function stream(bucket: R2Bucket, key: string, pieces: Piece[], headers: Headers): Response {
	const total = pieces.reduce((n, p) => n + (p instanceof Uint8Array ? p.length : p.length), 0);
	const { readable, writable } = new FixedLengthStream(total);
	void (async () => {
		try {
			for (const p of pieces) {
				if (p instanceof Uint8Array) {
					const w = writable.getWriter();
					await w.write(p);
					w.releaseLock();
				} else if (p.length > 0) {
					const obj = await bucket.get(key, { range: { offset: p.offset, length: p.length } });
					if (!obj) throw new Error("gone");
					await obj.body.pipeTo(writable, { preventClose: true });
				}
			}
			await writable.close();
		} catch (e) {
			await writable.abort(e).catch(() => {});
		}
	})();
	headers.set("content-length", String(total));
	return new Response(readable, { status: 200, headers });
}

async function range(bucket: R2Bucket, key: string, offset: number, length: number): Promise<Uint8Array | null> {
	if (length <= 0) return new Uint8Array(0);
	const obj = await bucket.get(key, { range: { offset, length } });
	return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
}

/**
 * A download of `key` with `tags` written in, or null when the format isn't one we tag (or the file
 * isn't laid out the way we expect). Callers fall back to the untouched file.
 */
export async function taggedDownload(bucket: R2Bucket, key: string, tags: SongTags, headers: Headers): Promise<Response | null> {
	const ext = key.split(".").pop()?.toLowerCase();
	const meta = await bucket.head(key);
	if (!meta) return null;
	const size = meta.size;
	const head = await range(bucket, key, 0, Math.min(size, HEAD_BYTES));
	if (!head) return null;

	if (ext === "mp3") {
		const skip = id3Length(head);
		if (skip > size) return null;
		return stream(bucket, key, [id3v2(tags), { offset: skip, length: size - skip }], headers);
	}

	if (ext === "wav" && head.length >= 12 && fourcc(head, 0) === "RIFF" && fourcc(head, 8) === "WAVE") {
		const front = walk(head, 0, 12);
		const data = front.data;
		if (!data) return null;
		const dataEnd = data.start + 8 + data.size + (data.size % 2);
		// 0xFFFFFFFF sizes (streamed or RF64-style files) and truncated files are left alone.
		if (data.size === 0xffffffff || dataEnd > size || size - dataEnd > TAIL_BYTES) return null;
		const tailBytes = await range(bucket, key, dataEnd, size - dataEnd);
		if (!tailBytes) return null;
		const tail = walk(tailBytes, dataEnd, 0).chunks;
		const keep = (c: Chunk) => !isOldTag(c) && c.start + c.length <= size;
		const slice = (c: Chunk) => (c.start + c.length <= head.length ? head.slice(c.start, c.start + c.length) : null);
		const before: Uint8Array[] = [];
		for (const c of front.chunks.filter(keep)) {
			const bytes = slice(c);
			if (!bytes) return null;
			before.push(bytes);
		}
		const after = tail.filter(keep).map((c) => tailBytes.slice(c.start - dataEnd, c.start - dataEnd + c.length));
		const added = [infoList(tags), chunk("id3 ", id3v2(tags))];
		const dataLength = dataEnd - data.start;
		const riffSize = 4 + [...before, ...after, ...added].reduce((n, b) => n + b.length, 0) + dataLength;
		return stream(
			bucket,
			key,
			[concat([ascii("RIFF"), u32le(riffSize), ascii("WAVE"), ...before]), { offset: data.start, length: dataLength }, concat([...after, ...added])],
			headers,
		);
	}
	return null;
}
