// Song details written into downloaded files, so a car stereo, Finder or another music app shows the
// title, artist and cover the owner set in Pocket. MP3 gets an ID3v2.3 tag up front; WAV gets an
// "id3 " chunk plus a LIST/INFO chunk at the end. Other formats are served as they are.
//
// The audio itself is never copied or re-encoded: the response is the new header bytes followed by
// the stored object streamed straight from R2. Details already in the file that Pocket has nothing
// better for (a comment, the composer, a cover when the song has none) stay.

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
/** An old MP3 tag up to this big (they hold cover pictures) is read to keep what's in it. */
const OLD_TAG_BYTES = 16 * 1024 * 1024;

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

/** Text of an ID3 string in any of its encodings (0 Latin-1, 1 UTF-16 with BOM, 2 UTF-16BE, 3 UTF-8), split at its NULs. */
function id3Strings(encoding: number, b: Uint8Array): string[] {
	if (encoding === 0) return Array.from(b, (c) => String.fromCharCode(c)).join("").split("\0");
	if (encoding === 3) return new TextDecoder().decode(b).split("\0");
	let little = encoding === 1 && b[0] === 0xff && b[1] === 0xfe;
	let out = "";
	for (let i = 0; i + 1 < b.length; i += 2) {
		const c = little ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!;
		if (c === 0xfeff) continue;
		if (c === 0xfffe) little = !little;
		else out += String.fromCharCode(c);
	}
	return out.split("\0");
}

/** Two strings in one frame (description + value) share an encoding. */
function id3Pair(prefix: Uint8Array, description: string, value: string): Uint8Array {
	const wide = !/^[\x00-\xff]*$/.test(description + value);
	const text = (s: string) => (wide ? id3Text(`${s}\u0100`).slice(1, -2) : id3Text(s).slice(1));
	return concat([Uint8Array.of(wide ? 1 : 0), prefix, text(description), new Uint8Array(wide ? 2 : 1), text(value)]);
}

/** A v2.4 frame's content as v2.3 readers expect it, or null when v2.3 has no such thing. */
function from24(id: string, body: Uint8Array): { id: string; body: Uint8Array } | null {
	const encoding = body[0]!;
	if (id === "TDRC") return { id: "TYER", body: id3Text(id3Strings(encoding, body.slice(1))[0]!.slice(0, 4)) };
	if (/^(TD(EN|OR|RL|TG)|TIPL|TMCL|TMOO|TPRO|TSST|RVA2|EQU2|ASPI|SEEK|SIGN)$/.test(id)) return null;
	if (id === "TXXX") {
		const [description = "", ...value] = id3Strings(encoding, body.slice(1));
		return { id, body: id3Pair(new Uint8Array(0), description, value.filter(Boolean).join("/")) };
	}
	if (id === "COMM" || id === "USLT") {
		const [description = "", ...value] = id3Strings(encoding, body.slice(4));
		return { id, body: id3Pair(body.slice(1, 4), description, value.join("")) };
	}
	if (id[0] === "T") return { id, body: id3Text(id3Strings(encoding, body.slice(1)).filter(Boolean).join("/")) };
	if (id === "APIC" || id === "GEOB" || id === "WXXX") {
		if (encoding === 2) return null;
		return { id, body: encoding === 3 ? concat([Uint8Array.of(0), body.slice(1)]) : body };
	}
	return { id, body };
}

/** The frames of an existing v2.3/v2.4 tag. Anything compressed, encrypted or otherwise unusual is left out. */
export function id3Frames(tag: Uint8Array): { id: string; body: Uint8Array }[] {
	if (tag.length < 10 || tag[0] !== 0x49 || tag[1] !== 0x44 || tag[2] !== 0x33) return [];
	const major = tag[3]!;
	const unsafe = (at: number) => ((tag[at]! & 127) << 21) | ((tag[at + 1]! & 127) << 14) | ((tag[at + 2]! & 127) << 7) | (tag[at + 3]! & 127);
	const plain = (at: number) => ((tag[at]! << 24) | (tag[at + 1]! << 16) | (tag[at + 2]! << 8) | tag[at + 3]!) >>> 0;
	if ((major !== 3 && major !== 4) || tag[5]! & 0x80) return [];
	const end = Math.min(tag.length, 10 + unsafe(6));
	let at = 10;
	if (tag[5]! & 0x40) at += major === 4 ? unsafe(10) : 4 + plain(10);
	const out: { id: string; body: Uint8Array }[] = [];
	while (at + 10 <= end) {
		const id = fourcc(tag, at);
		const size = major === 4 ? unsafe(at + 4) : plain(at + 4);
		if (!/^[A-Z][A-Z0-9]{3}$/.test(id) || size === 0 || at + 10 + size > end) break;
		const body = tag.slice(at + 10, at + 10 + size);
		if (tag[at + 9] === 0) {
			const f = major === 4 ? from24(id, body) : { id, body };
			if (f) out.push(f);
		}
		at += 10 + size;
	}
	return out;
}

export function id3v2(tags: SongTags, old: { id: string; body: Uint8Array }[] = []): Uint8Array {
	const frames: Uint8Array[] = [frame("TIT2", id3Text(tags.title))];
	if (tags.artist) frames.push(frame("TPE1", id3Text(tags.artist)));
	if (tags.album) frames.push(frame("TALB", id3Text(tags.album)));
	if (tags.genre) frames.push(frame("TCON", id3Text(tags.genre)));
	if (tags.year) frames.push(frame("TYER", id3Text(String(tags.year))));
	if (tags.cover) {
		// Encoding, MIME, picture type 3 (front cover), empty description, image.
		frames.push(frame("APIC", concat([Uint8Array.of(0), ascii(tags.cover.mime), Uint8Array.of(0, 3, 0), tags.cover.data])));
	}
	const ours = new Set(["TIT2", ...(tags.artist ? ["TPE1"] : []), ...(tags.album ? ["TALB"] : []), ...(tags.genre ? ["TCON"] : [])]);
	if (tags.year) for (const id of ["TYER", "TDAT", "TIME", "TRDA"]) ours.add(id);
	if (tags.cover) ours.add("APIC");
	for (const f of old) if (!ours.has(f.id)) frames.push(frame(f.id, f.body));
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

/** `old` is the file's own LIST/INFO chunk; its fields stay unless we have something for them. */
function infoList(tags: SongTags, old?: Uint8Array): Uint8Array {
	const field = (id: string, value: string | number | null) => (value ? [chunk(id, concat([utf8(String(value)), Uint8Array.of(0)]))] : []);
	const ours: Record<string, unknown> = { INAM: tags.title, IART: tags.artist, IPRD: tags.album, IGNR: tags.genre, ICRD: tags.year };
	const rest = old ? walk(old, 0, 12).chunks.filter((c) => !ours[c.id] && c.start + c.length <= old.length) : [];
	return chunk(
		"LIST",
		concat([
			ascii("INFO"),
			...field("INAM", tags.title),
			...field("IART", tags.artist),
			...field("IPRD", tags.album),
			...field("IGNR", tags.genre),
			...field("ICRD", tags.year),
			...rest.map((c) => old!.slice(c.start, c.start + c.length)),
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
		const old = skip <= head.length ? head.slice(0, skip) : skip <= OLD_TAG_BYTES ? await range(bucket, key, 0, skip) : null;
		return stream(bucket, key, [id3v2(tags, old ? id3Frames(old) : []), { offset: skip, length: size - skip }], headers);
	}

	if (ext === "wav" && head.length >= 12 && fourcc(head, 0) === "RIFF" && fourcc(head, 8) === "WAVE") {
		const front = walk(head, 0, 12);
		const data = front.data;
		if (!data) return null;
		const dataEnd = data.start + 8 + data.size + (data.size % 2);
		// 0 and 0xFFFFFFFF sizes (never finished, streamed or RF64-style files) and truncated files are left alone.
		if (data.size === 0 || data.size === 0xffffffff || dataEnd > size || size - dataEnd > TAIL_BYTES) return null;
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
		const olds = [
			...front.chunks.filter(isOldTag).map(slice),
			...tail.filter((c) => isOldTag(c) && c.start + c.length <= size).map((c) => tailBytes.slice(c.start - dataEnd, c.start - dataEnd + c.length)),
		].filter((b) => b !== null);
		const oldInfo = olds.find((b) => fourcc(b, 0) === "LIST");
		const oldId3 = olds.find((b) => fourcc(b, 0) !== "LIST");
		const added = [infoList(tags, oldInfo), chunk("id3 ", id3v2(tags, oldId3 ? id3Frames(oldId3.slice(8)) : []))];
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
