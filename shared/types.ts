// Wire types shared by the API (api/) and every client (app/).
// Keep this file dependency-free so both toolchains can import it directly.

export interface User {
	id: string;
	email: string | null;
	displayName: string;
	hasApple: boolean;
	/** Whether a password can sign in to this account (missing from older servers). */
	hasPassword?: boolean;
	/** Pocket can email a code to show the address is theirs, and that hasn't happened yet. */
	confirmEmail?: boolean;
	/** Bytes this account can store; null for no limit. */
	storageLimit?: number | null;
	createdAt: number;
}

/** In bytes; `limit` null for none. */
export interface StorageUse {
	used: number;
	limit: number | null;
}

export interface AuthResponse {
	token: string;
	user: User;
}

export interface TrackVersion {
	id: string;
	trackId: string;
	versionNumber: number;
	/** What it's called instead of "v6". Null or missing: its number. */
	label?: string | null;
	/** What it's called instead of `filename`, which stays what the file was called. */
	name?: string | null;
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
	/** Where its bars and sections are (see bars.ts). Null or missing: the file hasn't been read for them yet. */
	bars?: BarInfo | null;
	/** On a stem's file: the version of the song its owner said it was made for. Read `versionOfStem` (stemVersions.ts). */
	madeFor?: string | null;
	/** What's special about it (see VERSION_FLARES). Missing: from a server that doesn't know them. */
	flares?: VersionFlare[];
	createdAt: number;
	/** Signed, expiring URL that streams/downloads this version (supports Range). */
	url: string;
}

/** Short enough to go on a button. */
export const MAX_VERSION_LABEL = 12;
export const MAX_VERSION_NAME = 120;
/** Shown as a small icon by a version's number, so that it doesn't have to be in its name. `has`: in a menu, `said`: in a line of text. */
export const VERSION_FLARES = [{ id: "vocals", label: "Vocals", has: "Has vocals", said: "with vocals" }] as const;
export type VersionFlare = (typeof VERSION_FLARES)[number]["id"];
/** The ones that are known here, always in the same order. */
export const flaresOf = (v: Pick<TrackVersion, "flares"> | null | undefined): VersionFlare[] => VERSION_FLARES.filter((f) => v?.flares?.includes(f.id)).map((f) => f.id);
const flaresSaid = (v: Pick<TrackVersion, "flares">) => VERSION_FLARES.filter((f) => v.flares?.includes(f.id)).map((f) => ` ${f.said}`).join("");

type Named = Pick<TrackVersion, "versionNumber" | "label">;
/** On a button: "v6", or what the owner calls it. */
export const versionTag = (v: Named) => v.label || `v${v.versionNumber}`;
/** The same where its flares can't be shown: "v6 with vocals". */
export const versionTagSaid = (v: Named & Pick<TrackVersion, "flares">) => versionTag(v) + flaresSaid(v);
/** "Version 6", or what the owner calls it. For where its flares are shown beside it. */
export const versionName = (v: Named) => v.label || `Version ${v.versionNumber}`;
/** In a line of text: "Version 6 with vocals". */
export const versionTitle = (v: Named & Pick<TrackVersion, "flares">) => versionName(v) + flaresSaid(v);
/** The file it came from, or what the owner calls that. */
export const versionFile = (v: Pick<TrackVersion, "filename" | "name">) => v.name || v.filename;

/** A named spot in the song, like FL's playlist time markers ("Chorus"). It lasts until the next one. */
export interface SongMarker {
	atMs: number;
	/** "" when the file only says where it is. */
	name: string;
}

/** What a version says about its own timeline, from the file (WAV exports with tempo and markers) or set by hand. */
export interface BarInfo {
	/** Exact tempo written in the file; null when it doesn't say. */
	bpm: number | null;
	/** Bar length in quarter notes: 4 for 4/4, 3 for 3/4, 3.5 for 7/8. */
	beats: number;
	/** Where bar 1 starts. Negative when the file starts later in the song; null when unknown. */
	startMs: number | null;
	markers: SongMarker[];
	/** Set or changed by the owner. */
	manual?: boolean;
}

/** Where a song is. "refining" is where most songs live: endlessly tweaked, rarely "done". */
export type TrackStatus = "idea" | "wip" | "mixing" | "refining" | "done" | "none";

export const TRACK_STATUSES: { id: TrackStatus; label: string }[] = [
	{ id: "idea", label: "Idea" },
	{ id: "wip", label: "WIP" },
	{ id: "mixing", label: "Mixing" },
	{ id: "refining", label: "Refining" },
	{ id: "done", label: "Done" },
	// Only ever picked by hand: someone else's song, something to listen to.
	{ id: "none", label: "No status" },
];

/** Shorter than this it's a loop or a sketch; from the second on it has the length of a whole song. */
const SKETCH_MS = 75_000;
const SONG_MS = 105_000;

/**
 * Automatic status, until the owner picks one by hand: how far it is by its length, or by how often it was exported,
 * whichever is further. (Migration 0017 did the same once for the songs there were.)
 */
export function autoStatus(versionCount: number, durationMs?: number | null): TrackStatus {
	const byLength = !durationMs || durationMs < SKETCH_MS ? 0 : durationMs < SONG_MS ? 1 : 2;
	const byVersions = versionCount >= 4 ? 2 : versionCount >= 2 ? 1 : 0;
	return (["idea", "wip", "refining"] as const)[Math.max(byLength, byVersions)]!;
}

/** Status colours (muted, readable on the dark UI; each hue distinct at a glance). */
export const STATUS_COLORS: Record<TrackStatus, string> = {
	idea: "#E6CF6E",
	wip: "#7CC4E8",
	mixing: "#C3A6F2",
	refining: "#F29E6D",
	done: "#9FD8A4",
	none: "#A09E98",
};

/** The twelve notes as stored, in pitch order. */
export const KEY_ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const ROOT_ALIASES: Record<string, number> = {
	C: 0, "B#": 0, "C#": 1, DB: 1, D: 2, "D#": 3, EB: 3, E: 4, FB: 4, F: 5, "E#": 5, "F#": 6, GB: 6,
	G: 7, "G#": 8, AB: 8, A: 9, "A#": 10, BB: 10, B: 11, CB: 11,
};

/**
 * Normalise what someone types ("F#m", "gb min", "A", "Bbmaj", "C# minor") to the stored form
 * ("F# minor", "A major"); null if it isn't a key.
 */
export function parseKey(input: string): string | null {
	// "A#/Bb", "C#m/Dbm": both names for the same key; the first one decides.
	const m = input.trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/\s*\/.*$/, "").match(/^([A-Ga-g])\s*([#b]?)\s*(.*)$/);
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

/** Black keys go by two names; show both rather than pick one ("A#/Bb"). */
const SHARP_OF: Record<string, string> = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#", "C#": "C#", "D#": "D#", "F#": "F#", "G#": "G#", "A#": "A#" };
const FLAT_OF: Record<string, string> = { "C#": "Db", "D#": "Eb", "F#": "Gb", "G#": "Ab", "A#": "Bb" };

/** Who it's by, from Song info. Not when that's who produced it: the name is there already. */
export const artistOf = (t: { artist?: string | null; producer?: string | null }) =>
	t.artist && t.artist.trim().toLowerCase() !== producersOf(t).join(", ").toLowerCase() ? t.artist : null;

/** "F# minor" → "F#m/Gbm", "Bb major" → "A#/Bb", "A major" → "A" (compact, how producers write it). */
export function shortKey(key: string | null | undefined): string {
	if (!key) return "";
	const [root = "", mode] = key.split(" ");
	const m = mode === "minor" ? "m" : "";
	const sharp = SHARP_OF[root];
	return sharp ? `${sharp}${m}/${FLAT_OF[sharp]}${m}` : `${root}${m}`;
}

export type NotesStyle = "text" | "list";

/** The people a song says it's produced by, each once. */
export function producersOf(t: { producer?: string | null }): string[] {
	const seen = new Set<string>();
	return (t.producer ?? "")
		.split(",")
		.map((name) => name.trim().replace(/\s+/g, " "))
		.filter((name) => name && !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));
}
/** As it's stored; null for nobody. */
export const vocalistsOf = (t: { vocalist?: string | null }) => producersOf({ producer: t.vocalist });
export const joinProducers = (names: string[]): string | null => producersOf({ producer: names.join(",") }).join(", ") || null;
export const hasProducer = (t: { producer?: string | null }, name: string) => producersOf(t).some((x) => x.toLowerCase() === name.toLowerCase());
/**
 * Everyone who had a part in a song, each once: one person can produce one song and rap on the next. Names are all there is
 * to go by, whatever their capitals.
 */
export const peopleOf = (t: { producer?: string | null; vocalist?: string | null; artist?: string | null }): string[] =>
	producersOf({ producer: [t.producer, t.vocalist, t.artist].filter(Boolean).join(",") });
export const hasPerson = (t: Parameters<typeof peopleOf>[0], name: string) => peopleOf(t).some((x) => x.toLowerCase() === name.toLowerCase());
/** How a person's own name is written in there: a comma would make two of it. */
export const producerName = (name: string) => name.replace(/,/g, " ").replace(/\s+/g, " ").trim();
/** The list with one of them called something else, or null when they aren't in it. */
export function renameProducer(t: { producer?: string | null }, from: string, to: string): string | null {
	const old = producerName(from).toLowerCase();
	const now = producerName(to);
	if (!old || !now || !hasProducer(t, old)) return null;
	return joinProducers(producersOf(t).map((x) => (x.toLowerCase() === old ? now : x)));
}

/** A song's text and bullet points. Songs saved before the two were split have one of them, by style. */
export function generalNotes(t: { notes?: string | null; notesText?: string; notesBullets?: string; notesStyle?: NotesStyle | null }): { text: string; bullets: string } {
	const list = t.notesStyle === "list";
	const old = t.notes ?? "";
	return { text: t.notesText ?? (list ? "" : old), bullets: t.notesBullets ?? (list ? old : "") };
}

/** A bullet list read from notes text: "- " starts a bullet, other lines continue the one above. */
export function notesToBullets(text: string): string[] {
	const out: string[] = [];
	for (const line of text.split("\n")) {
		const m = line.match(/^\s*[-•*]\s?(.*)$/);
		if (m) out.push(m[1]!);
		else if (out.length) out[out.length - 1] += `\n${line}`;
		else if (line.trim()) out.push(line);
	}
	return out.map((b) => b.replace(/\n+$/, ""));
}

/** A point that's a to-do says so in front, as in Markdown: "[ ] " while it's open, "[x] " when it's done. */
export function readPoint(point: string): { text: string; todo: boolean; done: boolean } {
	const m = point.match(/^\[([ xX])\] ?/);
	return m ? { text: point.slice(m[0].length), todo: true, done: m[1] !== " " } : { text: point, todo: false, done: false };
}
export const writePoint = ({ text, todo, done }: { text: string; todo: boolean; done: boolean }) => (todo ? `[${done ? "x" : " "}] ${text}` : text);

/** The bullets written out as text, one "- " line each. */
export const bulletsToNotes = (bullets: string[]) => bullets.map((b) => `- ${b}`).join("\n");

export interface Track {
	id: string;
	title: string;
	status: TrackStatus;
	/** Pocket picks the status from activity until the owner sets one. */
	statusAuto: boolean;
	currentVersion: TrackVersion | null;
	/** File name of the newest version, which isn't always the current one. */
	latestFile?: string | null;
	/** What the files of all its versions are called, and the names given to them. Only when there are several. */
	files?: string[];
	versionCount: number;
	tagIds: string[];
	/** Signed URL for a custom cover image, or null to render the monogram. */
	coverUrl: string | null;
	/** Notes for the whole track (not pinned to a time), as text. */
	notesText?: string;
	/** Its bullet points, one per "- " line. Separate from the text: neither is ever turned into the other. */
	notesBullets?: string;
	/** Which of the two is showing. */
	notesStyle: NotesStyle;
	/** Before the two were split: whichever is showing. Still sent for older apps; read `generalNotes(t)`. */
	notes?: string;
	/** Song details the owner typed in (null until they do). Shown on lock screens / car displays and written into downloaded files. */
	artist: string | null;
	album: string | null;
	genre: string | null;
	year: number | null;
	/** Who produced it, several separated by commas; read `producersOf(t)`. Missing from older servers. */
	producer?: string | null;
	/** Who sings or raps on it, written like `producer`; read `vocalistsOf(t)`. Never on a page others see. */
	vocalist?: string | null;
	/** What's known about the samples in it: where they're from, whether they're cleared. */
	samples?: string | null;
	/** When it was made a favorite. Missing from older servers. */
	favoriteAt?: number | null;
	/** Set on stems: the song this is a part of. Stems stay out of the main track list. */
	parentId: string | null;
	/** Only in the apps: the name of the device it's on, when that's another one. It can't be played here. */
	onlyOn?: string;
	/** Pocket thinks this may be a stem of that song and is waiting for the owner to say. */
	suggestedParentId: string | null;
	createdAt: number;
	updatedAt: number;
}

/** A version taken out of its song. `made` is null when it was folded into a stem that was already there. */
export interface SplitVersionResponse {
	from: Track;
	made: Track | null;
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
	/** From the server: the ones in the cloud. (In the apps: everything in it, like `order`.) */
	trackIds: string[];
	/** Everything in it, the songs that are only on some device included. */
	order?: string[];
	coverUrl: string | null;
	createdAt: number;
	updatedAt: number;
}

export type Collection = Pack;

/** What the other devices know about a song that's only on one of them. */
export interface DeviceSong {
	id: string;
	title: string;
	artist: string | null;
	durationMs: number | null;
	deviceId: string;
	deviceName: string;
	/** Deleted there, but it can still be put back. */
	hidden?: boolean;
}

export interface Library {
	tracks: Track[];
	tags: Tag[];
	packs: Pack[];
	/** The ones in a collection. */
	deviceSongs?: DeviceSong[];
	/** What the editor's projects take up in the cloud, besides songs. */
	projectBytes?: number;
	serverTime: number;
}

/** "comment" is a plain note (the default, and what listeners leave); "todo" is one marked as something to do. */
export type NoteKind = "todo" | "comment";

/** An export folder: its songs that are in Pocket, each with its path inside (separated by "/") and its song's id. */
export interface FolderRoot {
	name: string;
	songs: [path: string, trackId: string][];
}
/** A computer's export folders, to look through on other devices. */
export interface FolderMap {
	deviceId: string;
	deviceName: string;
	roots: FolderRoot[];
	updatedAt: number;
}

/** Comments from shared links. Newer than `seenAt`: not looked at yet. */
export interface CommentNews {
	items: Note[];
	/** What they started or answered: every comment in those conversations, yours too. Missing: from an older server. */
	threads?: Note[];
	seenAt: number;
}

/** Deleted songs and versions can be brought back for this long. */
export const TRASH_DAYS = 30;

/** Something in Recently deleted: a song (with its stems) or one version of a song. */
export interface TrashItem {
	/** Id of the song or version. */
	id: string;
	kind: "track" | "version";
	/** The song's name, for a version too. */
	title: string;
	coverUrl: string | null;
	/** Versions only. `label`: what it was called instead of its number. */
	versionNumber: number | null;
	label?: string | null;
	filename: string | null;
	versionCount: number;
	stemCount: number;
	sizeBytes: number;
	deletedAt: number;
}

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
	/** An answer to this comment. Never to another answer: those are all in one row under it. */
	parentId?: string | null;
	/** About the whole song, not a moment in it (`atMs` says nothing then). Only people with a link write these. */
	general?: boolean;
	createdAt: number;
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
	/** People with the link see what's written on the song: the owner's notes and each other's comments. */
	showNotes: boolean;
	/** The page says which version it plays. */
	showVersion: boolean;
	/** An A/B link: the two versions it compares. */
	ab: [string, string] | null;
	createdAt: number;
}

export interface ShareSettings {
	/** Duration from now in ms, or null for no expiry. */
	expiresInMs?: number | null;
	/** New password, or null/"" to remove it. Omit to leave unchanged. */
	password?: string | null;
	allowDownload?: boolean;
	allowComments?: boolean;
	showNotes?: boolean;
	showVersion?: boolean;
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
	/** A stem's file: the version of the song it was made for. Ignored when it turns out not to be one of that song's. */
	madeFor?: string;
}

/** Which of these files (by filename + size) are already in the library. */
export interface UploadCheckRequest {
	/** `modifiedAt` (ms): a file rendered after the version here was made is a new mix, even at the same size. */
	files: { filename: string; sizeBytes: number; modifiedAt?: number }[];
}
export interface UploadCheckResponse {
	/** For each of `existing`: the song it's in. (Not sent by servers from before 2026-12-28.) */
	tracks?: string[];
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
	/** Read from the file by the client. */
	bars?: BarInfo | null;
	/** File it under this song as a stem, whatever it's called. (Start such an upload with `forceNewTrack`.) */
	stemOf?: string;
}

/** completeUpload's response: the track, plus a note if the render matched the previous version. */
export type CompleteUploadResponse = Track & {
	/** Set when the upload was byte-for-byte the same audio as this version, so it was dropped. */
	duplicateOfVersion?: number;
	/** The number the new version got (createUpload's is only a guess: others may finish first). */
	uploadedVersionNumber?: number;
};

export interface MediaUrl {
	url: string;
	expiresAt: number;
}

export interface PublicShare {
	kind: "track" | "pack";
	title: string;
	/** The picture that was chosen for the collection. Null: the songs' own. */
	coverUrl: string | null;
	/** Who made the link. That needn't be who made the music: see `producer`. */
	ownerName: string;
	createdAt: number;
	/** Null: it never expires. */
	expiresAt: number | null;
	allowComments: boolean;
	/** What the owner and others wrote is there to read. */
	showNotes: boolean;
	/** `tracks` are A and B: two versions (or stems) of one song. */
	ab: boolean;
	tracks: {
		id: string;
		versionId: string;
		title: string;
		artist: string | null;
		/** Read `producersOf(t)`. */
		producer: string | null;
		/** "v2". Null unless the owner shows it. */
		version: string | null;
		/** A/B: what it's called there. "v2", "Drums". */
		name: string;
		bpm: number | null;
		key: string | null;
		bars: BarInfo | null;
		bpmManual: boolean;
		lufs: number | null;
		durationMs: number | null;
		peaks: number[] | null;
		coverUrl: string | null;
		streamUrl: string;
		/** Present only when the owner allows downloads. */
		downloadUrl: string | null;
	}[];
}

/** A comment as people with a link see it. */
export interface PublicNote {
	id: string;
	parentId: string | null;
	trackId: string;
	versionId: string;
	atMs: number;
	endMs: number | null;
	/** About the whole song. */
	general: boolean;
	body: string;
	/** Null: the owner of the song. */
	author: string | null;
	createdAt: number;
}

export interface ApiError {
	error: string;
	message: string;
}

export const AUDIO_EXTENSIONS = ["wav", "mp3", "m4a", "aac", "flac", "aif", "aiff", "ogg", "opus"] as const;

/** Only real audio extensions: the ".12" of "beat no.12" is part of the name. */
const EXTENSION = new RegExp(`\\.(${AUDIO_EXTENSIONS.join("|")})$`, "i");
export const stripAudioExt = (s: string) => s.replace(EXTENSION, "").trim();

// Words DAWs and producers tack onto re-exports: "Song (Master)", "song_final_mix", "Song - bounce 3".
const RENDER_WORDS = "final|finished|master(ed)?|mix(ed|down)?|bounce|export(ed)?|render(ed)?|rough|demo|edit|new|updated?|alt|copy|wip|draft|ref(erence)?";
const TRAILERS = [
	/[\s_-]*\((\d+|copy)\)$/i, // "(1)", "(copy)" from Finder/Explorer duplicates
	/[\s_-]*[([]([^)\]]*)[)\]]$/i, // "(Final Mix)", "[master]" — only stripped if every word is a render word (checked below)
	/[\s_-]+v(er(sion)?)?[\s_-]*\d+([._]\d+)?$/i, // "v2", "ver 3", "version 2.1"
	/[\s_-]+\d{2,4}[-_.]\d{1,2}[-_.]\d{1,4}$/i, // dates: "2026-12-16", "12.16.26"
	new RegExp(`[\\s_-]+(${RENDER_WORDS})([\\s_-]*\\d+)?$`, "i"), // "final", "mix 2", "bounce3"
	/(?<=[^\s_\d])_\d{1,2}$/, // "song_2": the underscore suffix a re-export to the same folder gets
];

// Tempo/key tags producers put in export names: "flies 156BPM C#m", "lum 160bpm Bm or F#m", "sirens A#".
const BPM_NUM = /^(\d{2,3}(?:\.\d)?)$/;
const BPM_GLUED = /^(?:(\d{2,3}(?:\.\d)?)bpm|bpm(\d{2,3}))$/i;
// (No "mi"/"ma" endings: "Te Ama" and "mon ami" are names, and nobody writes A major that way.)
const KEY_TOKEN = /^([a-g])([#b♯♭]?)(m|min|minor|maj|major)?$/i;
/** "bb", "db", "dB": a flat key only right after a tempo ("140bpm bb"); otherwise a word or decibels. */
const LOOSE_FLAT = /^([a-g]b|[A-G]B|[a-g]B)$/;
const isBpmTok = (s: string | undefined) => !!s && (/^bpm$/i.test(s) || BPM_GLUED.test(s));
const MODE_WORD = /^(m|min|minor|maj|major)$/i;
const TAG_JOINERS = new Set(["or", "and", "in", "key", "/", "|", "&"]);

export interface TempoKeyTag {
	/** The title with the tag removed ("flies"), or the whole title when there's no tag. */
	base: string;
	bpm: number | null;
	/** Stored-form keys ("C# minor"); more than one when the name hedges ("Bm or F#m"). */
	keys: string[];
}

/**
 * Pull a trailing tempo/key tag off a title. A tag needs a BPM ("156bpm", "156 BPM") or an
 * unmistakable key ("C#m", "Bb", "F# minor"): a bare "A" or "Em" alone could be part of the name.
 */
export function splitTempoKey(title: string): TempoKeyTag {
	const none = { base: title, bpm: null, keys: [] };
	const re = /[a-z0-9#♯♭.]+|[/|&]/gi;
	const toks: { text: string; start: number }[] = [];
	for (let m: RegExpExecArray | null; (m = re.exec(title)); ) toks.push({ text: m[0], start: m.index });
	let bpm: number | null = null;
	let hasBpm = false;
	let strongKey = false;
	const keys: string[] = [];
	let start = toks.length;
	for (let i = toks.length - 1; i >= 0; i--) {
		const t = toks[i]!.text.replace(/\.$/, "");
		const glued = t.match(BPM_GLUED);
		if (glued) {
			hasBpm = true;
			bpm = Number(glued[1] ?? glued[2]);
		} else if (/^bpm$/i.test(t) && i > 0 && BPM_NUM.test(toks[i - 1]!.text)) {
			hasBpm = true;
			bpm = Number(toks[i - 1]!.text);
			i--;
		} else if (MODE_WORD.test(t) && t.length > 1 && i > 0 && KEY_TOKEN.test(toks[i - 1]!.text) && !KEY_TOKEN.exec(toks[i - 1]!.text)![3]) {
			// "F# minor"
			const k = parseKey(`${toks[i - 1]!.text} ${t}`);
			if (!k) break;
			keys.unshift(k);
			strongKey = true;
			i--;
		} else if (KEY_TOKEN.test(t)) {
			if (LOOSE_FLAT.test(t) && !isBpmTok(toks[i - 1]?.text)) break;
			const k = parseKey(t.replace(/^([a-g])/i, (c) => c.toUpperCase()));
			if (!k) break;
			const m = KEY_TOKEN.exec(t)!;
			if (m[2] || (m[3] && m[3].length > 1)) strongKey = true;
			keys.unshift(k);
		} else if (TAG_JOINERS.has(t.toLowerCase())) {
			// fine inside a tag ("Bm or F#m"); trimmed off the front below
		} else break;
		start = i;
	}
	while (start < toks.length && TAG_JOINERS.has(toks[start]!.text.toLowerCase())) start++;
	if (start >= toks.length || start === 0 || !(hasBpm || strongKey)) return none;
	const base = title.slice(0, toks[start]!.start).replace(/[\s_\-(\[,]+$/, "").trim();
	if (!base) return none;
	return { base, bpm: bpm != null && bpm >= 40 && bpm <= 250 ? bpm : null, keys: [...new Set(keys)] };
}

/** Tempo/key written in an export's file name, ignoring the extension and duplicate trailers ("_2", "(1)"). */
export function tempoKeyFromFilename(filename: string): { bpm: number | null; keys: string[] } {
	let t = stripAudioExt(filename);
	for (let i = 0; i < 3; i++) t = t.replace(/[\s_-]*\((\d+|copy)\)$/i, "").replace(/(?<=\S)_\d{1,2}$/, "").trim();
	const { bpm, keys } = splitTempoKey(t);
	return { bpm, keys };
}

/**
 * Strip version/render/tempo-key trailers ("_5", "v2", "(Final Mix)", "156BPM C#m") while keeping
 * original casing and spacing: "julien_5.mp3" → "julien", "My Song v2.wav" → "My Song".
 */
export function stripTitleTrailers(raw: string): string {
	let t = stripAudioExt(raw);
	const words = new RegExp(`^((${RENDER_WORDS}|v?\\d+)[\\s_-]*)+$`, "i");
	for (let guard = 0; guard < 8; guard++) {
		const before = t;
		for (const re of TRAILERS) {
			const m = t.match(re);
			if (!m || m.index === 0) continue;
			// Bracketed text only goes if it's purely render words ("(Final Mix)", not "(feat. X)" or "[drums]").
			if (re === TRAILERS[1] && !words.test(m[1]!.trim())) continue;
			t = t.slice(0, m.index).trim();
		}
		// "flies 156bpm c#m" is the same song as "flies" (a parenthesised tag too: "flies (156 bpm)").
		t = splitTempoKey(t.replace(/[\s_-]*[([]([^)\]]*)[)\]]$/, (all, inner: string) => (splitTempoKey(`x ${inner}`).base === "x" ? "" : all))).base;
		if (t === before) break;
	}
	return t || stripAudioExt(raw) || raw;
}

/**
 * Normalize a title so re-exports group as versions of one track: "Song v2", "song_final (1)",
 * "Song (Master)", "SONG - mixdown 3", "song_2", "song 2026-12-16" and "song 140bpm Am" all map to "song". A number
 * after a space ("Home 2", "track 808") is kept, since that's usually part of the name.
 */
export function titleKey(title: string): string {
	return stripTitleTrailers(title).toLowerCase().replace(/[\s_-]+/g, " ").trim();
}

/** Display title from a filename: strip extension and version/render trailers ("julien_5.mp3" → "julien"). */
export function titleFromFilename(filename: string): string {
	return stripTitleTrailers(filename);
}

/** A file a project of the editor needs. `version`: it's this version of a song in the library, so it isn't stored again. */
export interface ProjectSourceRef {
	id: string;
	version?: string;
}
/** A project of the editor in the cloud. */
export interface ProjectRef {
	id: string;
	rev: number;
	/** Which state it is: the same one on a device means there's nothing to fetch. */
	mark: string;
	/** Files that aren't in the cloud (any more): a device that has them sends them. */
	missing: string[];
}
