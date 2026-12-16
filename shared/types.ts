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
	createdAt: number;
	/** Signed, expiring URL that streams/downloads this version (supports Range). */
	url: string;
}

export interface Track {
	id: string;
	title: string;
	currentVersion: TrackVersion | null;
	versionCount: number;
	tagIds: string[];
	/** Signed URL for a custom cover image, or null to render the monogram. */
	coverUrl: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface Tag {
	id: string;
	name: string;
	color: string;
}

export interface Pack {
	id: string;
	name: string;
	description: string;
	trackIds: string[];
	coverUrl: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface Library {
	tracks: Track[];
	tags: Tag[];
	packs: Pack[];
	serverTime: number;
}

export interface Note {
	id: string;
	trackId: string;
	versionId: string | null;
	atMs: number;
	body: string;
	createdAt: number;
}

export interface Share {
	token: string;
	kind: "track" | "pack";
	targetId: string;
	url: string;
	createdAt: number;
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
}

export interface MediaUrl {
	url: string;
	expiresAt: number;
}

export interface PublicShare {
	kind: "track" | "pack";
	title: string;
	ownerName: string;
	tracks: {
		id: string;
		title: string;
		durationMs: number | null;
		peaks: number[] | null;
		coverUrl: string | null;
		streamUrl: string;
	}[];
}

export interface ApiError {
	error: string;
	message: string;
}

export const AUDIO_EXTENSIONS = ["wav", "mp3", "m4a", "aac", "flac", "aif", "aiff", "ogg", "opus"] as const;

/** Normalize a title so re-exports ("Song v2", "song_final (1)") group as versions of one track. */
export function titleKey(title: string): string {
	return title
		.toLowerCase()
		.replace(/\.[a-z0-9]{2,5}$/, "")
		.replace(/[\s_-]*\(\d+\)$/, "")
		.replace(/[\s_-]+v(er(sion)?)?[\s_-]*\d+$/, "")
		.replace(/[\s_-]+/g, " ")
		.trim();
}

/** Display title from a filename: strip extension only. */
export function titleFromFilename(filename: string): string {
	return filename.replace(/\.[^.]+$/, "").trim() || filename;
}
