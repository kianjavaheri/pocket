// Wire types shared by the API (api/) and every client (app/).
// Keep this file dependency-free so both toolchains can import it directly.

export interface User {
	id: string;
	email: string | null;
	displayName: string;
	hasApple: boolean;
	createdAt: number;
}

export interface AuthResponse {
	token: string;
	user: User;
}

export interface TrackVersion {
	id: string;
	trackId: string;
	versionNumber: number;
	filename: string;
	mime: string;
	sizeBytes: number;
	durationMs: number | null;
	/** ~200 normalized peaks (0..1), or null if not computed yet. */
	peaks: number[] | null;
	/** Detected (or typed-in) tempo; null if unknown. */
	bpm: number | null;
	/** e.g. "F# minor"; null if unknown. */
	key: string | null;
	/** Integrated loudness (LUFS, BS.1770) and sample peak (dBFS). */
	lufs: number | null;
	peakDb: number | null;
	sampleRate: number | null;
	channels: number | null;
	/** Analysis has run (even if tempo/key couldn't be found). */
	analyzed: boolean;
	/** The owner typed these in; analysis leaves them alone. */
	bpmManual: boolean;
	keyManual: boolean;
	createdAt: number;
	/** Signed, expiring URL that streams/downloads this version (supports Range). */
	url: string;
}

/** Where a song is. "refining" is where most songs live: endlessly tweaked, rarely "done". */
export type TrackStatus = "idea" | "wip" | "mixing" | "refining" | "done";

export const TRACK_STATUSES: { id: TrackStatus; label: string }[] = [
	{ id: "idea", label: "Idea" },
	{ id: "wip", label: "WIP" },
	{ id: "mixing", label: "Mixing" },
	{ id: "refining", label: "Refining" },
	{ id: "done", label: "Done" },
];

/** Automatic status from how many versions exist (used until the owner picks one by hand). */
export function autoStatus(versionCount: number): TrackStatus {
	return versionCount >= 4 ? "refining" : versionCount >= 2 ? "wip" : "idea";
}

/** Status colours (muted, readable on the dark UI; each hue distinct at a glance). */
export const STATUS_COLORS: Record<TrackStatus, string> = {
	idea: "#E6CF6E",
	wip: "#7CC4E8",
	mixing: "#C3A6F2",
	refining: "#F29E6D",
	done: "#9FD8A4",
};

const KEY_ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const ROOT_ALIASES: Record<string, number> = {
	C: 0, "B#": 0, "C#": 1, DB: 1, D: 2, "D#": 3, EB: 3, E: 4, FB: 4, F: 5, "E#": 5, "F#": 6, GB: 6,
	G: 7, "G#": 8, AB: 8, A: 9, "A#": 10, BB: 10, B: 11, CB: 11,
};

/**
 * Normalise what someone types ("F#m", "gb min", "A", "Bbmaj", "C# minor") to the stored form
 * ("F# minor", "A major"); null if it isn't a key.
 */
export function parseKey(input: string): string | null {
	const m = input.trim().replace(/♯/g, "#").replace(/♭/g, "b").match(/^([A-Ga-g])\s*([#b]?)\s*(.*)$/);
	if (!m) return null;
	const root = ROOT_ALIASES[(m[1]!.toUpperCase() + (m[2] === "b" ? "B" : m[2])).toUpperCase()];
	if (root == null) return null;
	const rest = m[3]!.trim();
	let mode: "major" | "minor";
	if (rest === "" || rest === "M" || /^(maj(or)?|ma)$/i.test(rest)) mode = "major";
	else if (/^(m|min(or)?|mi|-)$/i.test(rest)) mode = "minor";
	else return null;
	return `${KEY_ROOTS[root]} ${mode}`;
}

/** "F# minor" → "F#m", "A major" → "A" (compact, how producers write it). */
export function shortKey(key: string | null | undefined): string {
	if (!key) return "";
	const [root, mode] = key.split(" ");
	return mode === "minor" ? `${root}m` : (root ?? "");
}

export interface Track {
	id: string;
	title: string;
	status: TrackStatus;
	/** Pocket picks the status from activity until the owner sets one. */
	statusAuto: boolean;
	currentVersion: TrackVersion | null;
	versionCount: number;
	tagIds: string[];
	/** Signed URL for a custom cover image, or null to render the monogram. */
	coverUrl: string | null;
	/** Free-form notes for the whole track (not pinned to a time). */
	notes: string;
	/** Set on stems: the song this is a part of. Stems stay out of the main track list. */
	parentId: string | null;
	/** Pocket thinks this may be a stem of that song and is waiting for the owner to say. */
	suggestedParentId: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface Tag {
	id: string;
	name: string;
	color: string;
}

/** Shown as "Collections" (a beat pack or a playlist); stored as packs. */
export interface Pack {
	id: string;
	name: string;
	description: string;
	trackIds: string[];
	coverUrl: string | null;
	createdAt: number;
	updatedAt: number;
}

export type Collection = Pack;

export interface Library {
	tracks: Track[];
	tags: Tag[];
	packs: Pack[];
	serverTime: number;
}

export type NoteKind = "todo" | "comment";

export interface Note {
	id: string;
	trackId: string;
	versionId: string | null;
	kind: NoteKind;
	atMs: number;
	/** End of a range note; null for a single moment. */
	endMs: number | null;
	body: string;
	/** To-dos: when checked off, and the version that was current then. */
	doneAt: number | null;
	doneVersionId: string | null;
	/** Set when someone left it through a share link; null if the owner wrote it. */
	authorName: string | null;
	createdAt: number;
}

/**
 * Guess whether a note is a reaction rather than something to fix, so "love this part" doesn't
 * land in the to-do list. Only a default: the note's kind can always be flipped.
 */
export function looksLikeComment(body: string): boolean {
	const t = body.toLowerCase();
	if (/\b(fix|too|needs?|change|cut|lower|raise|louder|quieter|remove|add|try|redo|rewrite|replace|muddy|harsh|clip|off|wrong|bad|boring)\b/.test(t)) return false;
	return /\b(love|like|nice|great|good|dope|fire|hard|crazy|insane|clean|perfect|beautiful|amazing|sick|keep|favorite|fav)\b|🔥|❤️|💯|😍|🤯/.test(t);
}

export interface Share {
	token: string;
	kind: "track" | "pack";
	targetId: string;
	url: string;
	/** null = never expires. */
	expiresAt: number | null;
	hasPassword: boolean;
	allowDownload: boolean;
	allowComments: boolean;
	createdAt: number;
}

export interface ShareSettings {
	/** Duration from now in ms, or null for no expiry. */
	expiresInMs?: number | null;
	/** New password, or null/"" to remove it. Omit to leave unchanged. */
	password?: string | null;
	allowDownload?: boolean;
	allowComments?: boolean;
}

/** Audio facts a client measured while decoding. */
export interface AudioAnalysis {
	bpm?: number | null;
	key?: string | null;
	lufs?: number | null;
	peakDb?: number | null;
	sampleRate?: number | null;
	channels?: number | null;
}

export interface CreateUploadRequest {
	filename: string;
	sizeBytes: number;
	mime: string;
	/** Optional explicit title; defaults to the filename without extension. */
	title?: string;
	/** Upload as a new version of this track. */
	trackId?: string;
	/** Skip automatic same-title version matching and always create a new track. */
	forceNewTrack?: boolean;
	/**
	 * When the file was rendered (ms), for back-catalog imports: the version is filed by this date
	 * (numbered before newer versions, not made current over them).
	 */
	exportedAt?: number;
}

/** Which of these files (by filename + size) are already in the library. */
export interface UploadCheckRequest {
	files: { filename: string; sizeBytes: number }[];
}
export interface UploadCheckResponse {
	/** Indexes into `files` that already exist as a version. */
	existing: number[];
}

export interface CreateUploadResponse {
	trackId: string;
	versionId: string;
	versionNumber: number;
	partSize: number;
	partCount: number;
	isNewTrack: boolean;
}

export interface CompleteUploadRequest {
	parts: { partNumber: number; etag: string }[];
	durationMs?: number | null;
	peaks?: number[] | null;
	analysis?: AudioAnalysis | null;
}

/** completeUpload's response: the track, plus a note if the render matched the previous version. */
export type CompleteUploadResponse = Track & {
	/** Set when the upload was byte-for-byte the same audio as this version, so it was dropped. */
	duplicateOfVersion?: number;
};

export interface MediaUrl {
	url: string;
	expiresAt: number;
}

export interface PublicShare {
	kind: "track" | "pack";
	title: string;
	ownerName: string;
	allowComments: boolean;
	tracks: {
		id: string;
		title: string;
		durationMs: number | null;
		peaks: number[] | null;
		coverUrl: string | null;
		streamUrl: string;
		/** Present only when the owner allows downloads. */
		downloadUrl: string | null;
	}[];
}

export interface ApiError {
	error: string;
	message: string;
}

export const AUDIO_EXTENSIONS = ["wav", "mp3", "m4a", "aac", "flac", "aif", "aiff", "ogg", "opus"] as const;

// Words DAWs and producers tack onto re-exports: "Song (Master)", "song_final_mix", "Song - bounce 3".
const RENDER_WORDS = "final|finished|master(ed)?|mix(ed|down)?|bounce|export(ed)?|render(ed)?|rough|demo|edit|new|updated?|alt|copy|wip|draft|ref(erence)?";
const TRAILERS = [
	/[\s_-]*\((\d+|copy)\)$/, // "(1)", "(copy)" from Finder/Explorer duplicates
	/[\s_-]*\[[^\]]*\]$/, // "[master]"
	/[\s_-]*\(([^)]*)\)$/, // "(Final Mix)" — only stripped if every word is a render word (checked below)
	/[\s_-]+v(er(sion)?)?[\s_-]*\d+([._]\d+)?$/, // "v2", "ver 3", "version 2.1"
	/[\s_-]+\d{2,4}[-_.]\d{1,2}[-_.]\d{1,4}$/, // dates: "2026-12-16", "12.16.26"
	new RegExp(`[\\s_-]+(${RENDER_WORDS})([\\s_-]*\\d+)?$`), // "final", "mix 2", "bounce3"
	/(?<=[^\s_\d])_\d{1,2}$/, // "song_2": the underscore suffix a re-export to the same folder gets
];

/**
 * Normalize a title so re-exports group as versions of one track: "Song v2", "song_final (1)",
 * "Song (Master)", "SONG - mixdown 3", "song_2" and "song 2026-12-16" all map to "song". A number
 * after a space ("Home 2", "track 808") is kept, since that's usually part of the name.
 */
export function titleKey(title: string): string {
	let t = title.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "").trim();
	const words = new RegExp(`^((${RENDER_WORDS}|v?\\d+)[\\s_-]*)+$`);
	for (let guard = 0; guard < 8; guard++) {
		const before = t;
		for (const re of TRAILERS) {
			const m = t.match(re);
			if (!m || m.index === 0) continue;
			// Parenthesised text only goes if it's purely render words ("(Final Mix)", not "(feat. X)").
			if (re === TRAILERS[2] && !words.test(m[1]!.trim())) continue;
			t = t.slice(0, m.index).trim();
		}
		if (t === before) break;
	}
	return t.replace(/[\s_-]+/g, " ").trim();
}

/** Display title from a filename: strip extension only. */
export function titleFromFilename(filename: string): string {
	return filename.replace(/\.[^.]+$/, "").trim() || filename;
}
