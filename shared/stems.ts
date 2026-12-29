// Stem detection: "chowa_8 synth", "chowa bass", "Chowa-808 C" are parts of the song "chowa".

import { splitTempoKey, stripAudioExt, titleKey } from "./types";

/** Words that make "<song> <words>" clearly a stem rather than a different song. */
const STEM_WORDS = new Set([
	"drum", "drums", "kick", "kicks", "snare", "snares", "clap", "claps", "hat", "hats", "hihat", "hihats", "perc", "percs",
	"percussion", "cymbal", "cymbals", "bass", "sub", "808", "808s", "vox", "vocal", "vocals", "acapella", "acappella",
	"adlib", "adlibs", "harmony", "harmonies", "choir", "synth", "synths", "lead", "leads", "pad", "pads", "pluck",
	"plucks", "arp", "arps", "keys", "piano", "rhodes", "organ", "melody", "melodies", "chord", "chords", "guitar",
	"guitars", "strings", "string", "brass", "horns", "horn", "bells", "flute", "sample", "samples", "fx", "sfx", "riser",
	"risers", "instruments", "instrument", "inst", "stem", "stems", "loop", "loops", "texture", "atmos", "ambience",
]);

const VERSION_TOKEN = /^v?\d{1,2}$/;
const MIN_SONG_KEY = 3;

export interface StemSong {
	id: string;
	/** titleKey of the song. */
	key: string;
}

export interface StemMatch {
	songId: string;
	/** The part after the song name, as typed ("synth", "808 C"). */
	stemTitle: string;
	/** titleKey of stemTitle: stems with the same key are versions of one stem. */
	stemKey: string;
	/** Exact song name plus a stem word. Otherwise (no stem word, or a near-miss spelling) ask first. */
	sure: boolean;
	/** The song's own number in there, as typed ("8" in "chowa_8 synth", "v8"). */
	version: string | null;
}

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9#]+/).filter(Boolean);

/** Edit distance, capped: returns >max as soon as it's exceeded. */
function distance(a: string, b: string, max: number): number {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		let best = i;
		for (let j = 1; j <= b.length; j++) {
			cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
			best = Math.min(best, cur[j]!);
		}
		if (best > max) return max + 1;
		prev = cur;
	}
	return prev[b.length]!;
}

/** The original-cased words after the first `count` tokens of `title`. */
function restAfter(title: string, count: number): string {
	const re = /[a-z0-9#]+/gi;
	let m: RegExpExecArray | null;
	let seen = 0;
	while ((m = re.exec(title))) {
		if (++seen === count) {
			const rest = title.slice(m.index + m[0].length).replace(/^[^a-z0-9#]+/i, "").trim();
			// "chowa [drums]": the bracket opened before the rest, so its closing half goes too.
			return /[([]/.test(rest) ? rest : rest.replace(/[)\]]+$/, "").trim();
		}
	}
	return "";
}

export class StemMatcher {
	private byFirst = new Map<string, { song: StemSong; toks: string[] }[]>();
	private all: { song: StemSong; toks: string[]; squashed: string }[] = [];

	constructor(songs: StemSong[]) {
		for (const song of songs) {
			if (song.key.replace(/\s/g, "").length < MIN_SONG_KEY) continue;
			const toks = tokens(song.key);
			if (!toks.length) continue;
			const list = this.byFirst.get(toks[0]!) ?? [];
			list.push({ song, toks });
			this.byFirst.set(toks[0]!, list);
			this.all.push({ song, toks, squashed: toks.join("") });
		}
	}

	/** Is `title` a stem of one of the songs? Picks the longest song name that fits. */
	match(rawTitle: string, excludeId?: string): StemMatch | null {
		// A tempo/key tag isn't a part name: "flies 156bpm C#m" is flies itself, "chowa drums 140bpm" is "drums".
		const title = splitTempoKey(stripAudioExt(rawTitle).replace(/(?<=\S)_\d{1,2}$/, "")).base;
		const t = tokens(title);
		if (t.length < 2) return null;

		let best: { song: StemSong; used: number; fuzzy: boolean } | null = null;
		for (const c of this.byFirst.get(t[0]!) ?? []) {
			if (c.song.id === excludeId || c.toks.length >= t.length) continue;
			if (!c.toks.every((w, i) => t[i] === w)) continue;
			if (!best || c.toks.length > best.used) best = { song: c.song, used: c.toks.length, fuzzy: false };
		}
		if (!best) {
			// Near misses: "chowa8 synth" / "chowwa synth" / "Chowa-bass" for the song "chowa".
			for (let n = 1; n < t.length && n <= 4; n++) {
				const head = t.slice(0, n).join("");
				for (const c of this.all) {
					if (c.song.id === excludeId || c.squashed.length < 5) continue;
					const d = head === c.squashed ? 0 : distance(head.replace(/\d{1,2}$/, ""), c.squashed, 1);
					if (d <= 1 && (!best || c.toks.length > best.used)) best = { song: c.song, used: n, fuzzy: true };
				}
				if (best) break;
			}
		}
		if (!best) return null;

		let used = best.used;
		// "chowa_8 synth": skip the song's version number.
		while (used < t.length - 1 && VERSION_TOKEN.test(t[used]!)) used++;
		const restTokens = t.slice(used);
		if (!restTokens.length || restTokens.every((w) => VERSION_TOKEN.test(w))) return null;
		const stemTitle = restAfter(title, used) || restTokens.join(" ");
		const stemKey = titleKey(stemTitle) || restTokens.join(" ");
		const sure = !best.fuzzy && restTokens.some((w) => STEM_WORDS.has(w));
		return { songId: best.song.id, stemTitle, stemKey, sure, version: used > best.used ? t[best.used]! : null };
	}
}
