// A song's stems go with its versions: v7 may have new drums while the bass is still the one from v5.
// Which version a stem's file was made for, and which files belong to the version that's on.

import { StemMatcher } from "./stems";
import { splitTempoKey, stripAudioExt, titleFromFilename, titleKey, type TrackVersion } from "./types";

type SongVersion = Pick<TrackVersion, "id" | "versionNumber" | "label" | "filename" | "createdAt">;
type StemFile = Pick<TrackVersion, "id" | "filename" | "createdAt" | "madeFor">;
interface Song<V extends SongVersion> {
	title: string;
	versions: V[];
}

/** Stems exported together with a new version can arrive a little before it. */
const TOGETHER_MS = 3 * 60_000;

/** The number a song's file ends in: 8 for "chowa_8.wav" and "chowa v8 140bpm.wav". */
function numberOf(filename: string): number | null {
	const m = splitTempoKey(stripAudioExt(filename)).base.match(/[\s_-]\(?v?(\d{1,2})\)?$/i);
	return m ? Number(m[1]) : null;
}

/** The version a stem's file names: "chowa_8 synth.wav" goes with "chowa_8.wav", "chowa v8 synth.wav" also with v8. */
export function versionNamed<V extends SongVersion>(filename: string, song: Song<V>): V | null {
	const keys = new Set([song.title, ...song.versions.map((v) => titleFromFilename(v.filename))].map(titleKey));
	const said = new StemMatcher([...keys].map((key) => ({ id: "song", key }))).match(filename)?.version;
	if (!said) return null;
	const n = Number(said.replace(/^v/i, ""));
	const newest = [...song.versions].sort((a, b) => b.versionNumber - a.versionNumber);
	return newest.find((v) => numberOf(v.filename) === n) ?? (/^v/i.test(said) ? newest.find((v) => v.versionNumber === n) : undefined) ?? null;
}

/** The version a stem's file was made for: the one its owner said, else the one in its name, else the newest there was. */
export function versionOfStem<V extends SongVersion>(file: StemFile, song: Song<V>): V | null {
	const said = file.madeFor && song.versions.find((v) => v.id === file.madeFor);
	if (said) return said;
	const named = versionNamed(file.filename, song);
	if (named) return named;
	const byDate = [...song.versions].sort((a, b) => a.createdAt - b.createdAt || a.versionNumber - b.versionNumber);
	return byDate.filter((v) => v.createdAt <= file.createdAt + TOGETHER_MS).pop() ?? byDate[0] ?? null;
}

export interface StemAt<S, F, V> {
	stem: S;
	/** The one of its files that goes with the version that's on. */
	file: F;
	/** The version it was made for: that one, or an older one it carries over from. */
	from: V;
	older: boolean;
}

/**
 * The stems as they were at version `onId`: of each the newest file made for it or for a version before it.
 * `first` is where stems start, for when there are none yet.
 */
export function stemsAt<S, F extends StemFile, V extends SongVersion>(song: Song<V>, onId: string | undefined, stems: { stem: S; files: F[] }[]): { list: StemAt<S, F, V>[]; first: V | null } {
	// (One that only just came in may not be in the list yet.)
	const on = song.versions.find((v) => v.id === onId) ?? [...song.versions].sort((a, b) => b.versionNumber - a.versionNumber)[0];
	if (!on) return { list: [], first: null };
	let first: V | null = null;
	const list: StemAt<S, F, V>[] = [];
	for (const { stem, files } of stems) {
		let best: { file: F; from: V } | null = null;
		for (const file of files) {
			const from = versionOfStem(file, song);
			if (!from) continue;
			if (!first || from.versionNumber < first.versionNumber) first = from;
			if (from.versionNumber > on.versionNumber) continue;
			const by = best && (from.versionNumber - best.from.versionNumber || file.createdAt - best.file.createdAt);
			if (by === null || by > 0) best = { file, from };
		}
		if (best) list.push({ stem, ...best, older: best.from.id !== on.id });
	}
	return { list, first };
}
