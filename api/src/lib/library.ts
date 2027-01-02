import type { BarInfo, DeviceSong, Library, Pack, Tag, Track, TrackStatus, TrackVersion, VersionFlare } from "../../../shared/types.ts";
import { signMediaUrl } from "./media.ts";

export interface Ctx {
	env: Env;
	origin: string;
	/** The app knows songs can have no status (older ones break on it, and see "Idea"). */
	noStatus?: boolean;
}

export interface VersionRow {
	id: string;
	track_id: string;
	user_id: string;
	version_number: number;
	r2_key: string;
	r2_upload_id: string | null;
	filename: string;
	mime: string;
	size_bytes: number;
	duration_ms: number | null;
	peaks: string | null;
	status: "uploading" | "ready";
	bpm: number | null;
	musical_key: string | null;
	lufs: number | null;
	peak_db: number | null;
	sample_rate: number | null;
	channels: number | null;
	analyzed_at: number | null;
	bpm_manual: number;
	key_manual: number;
	/** JSON (BarInfo). */
	bars: string | null;
	/** Typed in by the owner, instead of "v6" and the file's name. */
	label: string | null;
	name: string | null;
	/** On a stem: the song's version it was made for, if that's been said. */
	made_for: string | null;
	/** JSON (VersionFlare[]). */
	flares?: string | null;
	created_at: number;
}

export interface TrackRow {
	id: string;
	user_id: string;
	title: string;
	title_key: string;
	current_version_id: string | null;
	cover_key: string | null;
	notes: string | null;
	notes_style?: string | null;
	notes_bullets?: string | null;
	artist?: string | null;
	album?: string | null;
	genre?: string | null;
	year?: number | null;
	producer?: string | null;
	vocalist?: string | null;
	samples?: string | null;
	favorite_at?: number | null;
	status: TrackStatus;
	status_auto: number;
	no_status?: number;
	parent_id: string | null;
	suggested_parent_id: string | null;
	stem_lock: number;
	created_at: number;
	updated_at: number;
}

export async function toVersion(ctx: Ctx, v: VersionRow): Promise<TrackVersion> {
	return {
		url: await signMediaUrl(ctx.origin, ctx.env.MEDIA_SECRET, v.r2_key),
		id: v.id,
		trackId: v.track_id,
		versionNumber: v.version_number,
		label: v.label ?? null,
		name: v.name ?? null,
		filename: v.filename,
		mime: v.mime,
		sizeBytes: v.size_bytes,
		durationMs: v.duration_ms,
		peaks: v.peaks ? (JSON.parse(v.peaks) as number[]) : null,
		bpm: v.bpm ?? null,
		key: v.musical_key ?? null,
		lufs: v.lufs ?? null,
		peakDb: v.peak_db ?? null,
		sampleRate: v.sample_rate ?? null,
		channels: v.channels ?? null,
		analyzed: v.analyzed_at != null,
		bpmManual: !!v.bpm_manual,
		keyManual: !!v.key_manual,
		bars: v.bars ? (JSON.parse(v.bars) as BarInfo) : null,
		madeFor: v.made_for ?? null,
		flares: v.flares ? (JSON.parse(v.flares) as VersionFlare[]) : [],
		createdAt: v.created_at,
	};
}


async function cover(ctx: Ctx, key: string | null): Promise<string | null> {
	return key ? signMediaUrl(ctx.origin, ctx.env.MEDIA_SECRET, key) : null;
}

/** From [[filename, name], …]: each once. */
const fileNames = (json: string) => [...new Set((JSON.parse(json) as (string | null)[][]).flat().filter((x): x is string => !!x))];

/** Load tracks (optionally a single one) for a user, fully hydrated. */
export async function loadTracks(ctx: Ctx, userId: string, trackId?: string): Promise<Track[]> {
	const { DB } = ctx.env;
	const filter = trackId ? "AND t.id = ?2" : "";
	const params = trackId ? [userId, trackId] : [userId];

	const [tracks, versions, counts, tags] = await DB.batch([
		DB.prepare(
			`SELECT t.*, (SELECT v.filename FROM track_versions v WHERE v.track_id = t.id AND v.status = 'ready' ORDER BY v.version_number DESC LIMIT 1) AS latest_file,
			 (SELECT json_group_array(json_array(v.filename, v.name)) FROM track_versions v WHERE v.track_id = t.id AND v.status = 'ready') AS files,
			 EXISTS (SELECT 1 FROM tracks p WHERE p.id = t.suggested_parent_id AND p.parent_id IS NULL AND p.current_version_id IS NOT NULL) AS suggestion_ok
			 FROM tracks t WHERE t.user_id = ?1 ${filter} ORDER BY t.updated_at DESC`,
		).bind(...params),
		DB.prepare(
			`SELECT v.* FROM track_versions v JOIN tracks t ON t.current_version_id = v.id WHERE t.user_id = ?1 ${filter}`,
		).bind(...params),
		DB.prepare(
			`SELECT v.track_id, COUNT(*) AS n FROM track_versions v JOIN tracks t ON t.id = v.track_id
			 WHERE t.user_id = ?1 AND v.status = 'ready' ${filter} GROUP BY v.track_id`,
		).bind(...params),
		DB.prepare(
			`SELECT tt.track_id, tt.tag_id FROM track_tags tt JOIN tracks t ON t.id = tt.track_id WHERE t.user_id = ?1 ${filter}`,
		).bind(...params),
	]);

	const versionById = new Map((versions!.results as unknown as VersionRow[]).map((v) => [v.id, v]));
	const countByTrack = new Map((counts!.results as { track_id: string; n: number }[]).map((r) => [r.track_id, r.n]));
	const tagsByTrack = new Map<string, string[]>();
	for (const r of tags!.results as { track_id: string; tag_id: string }[]) {
		const list = tagsByTrack.get(r.track_id) ?? [];
		list.push(r.tag_id);
		tagsByTrack.set(r.track_id, list);
	}

	const rows = (tracks!.results as unknown as (TrackRow & { suggestion_ok: number; latest_file: string | null; files: string })[]).filter((t) => t.current_version_id);
	return Promise.all(
		rows.map(async (t) => {
			const v = t.current_version_id ? versionById.get(t.current_version_id) : undefined;
			return {
				id: t.id,
				title: t.title,
				status: t.no_status && ctx.noStatus ? "none" : (t.status ?? "idea"),
				statusAuto: t.status_auto !== 0,
				currentVersion: v ? await toVersion(ctx, v) : null,
				latestFile: t.latest_file,
				...((countByTrack.get(t.id) ?? 0) > 1 ? { files: fileNames(t.files) } : {}),
				versionCount: countByTrack.get(t.id) ?? 0,
				tagIds: tagsByTrack.get(t.id) ?? [],
				coverUrl: await cover(ctx, t.cover_key),
				...notesJson(t),
				artist: t.artist ?? null,
				album: t.album ?? null,
				genre: t.genre ?? null,
				year: t.year ?? null,
				producer: t.producer ?? null,
				vocalist: t.vocalist ?? null,
				samples: t.samples ?? null,
				favoriteAt: t.favorite_at ?? null,
				parentId: t.parent_id ?? null,
				// A suggestion pointing at a song that's gone (or now a stem) is stale.
				suggestedParentId: t.suggestion_ok ? t.suggested_parent_id : null,
				createdAt: t.created_at,
				updatedAt: t.updated_at,
			} satisfies Track;
		}),
	);
}

export async function loadTags(env: Env, userId: string): Promise<Tag[]> {
	const { results } = await env.DB.prepare("SELECT id, name, color FROM tags WHERE user_id = ? ORDER BY created_at").bind(userId).all<Tag>();
	return results;
}

export async function loadPacks(ctx: Ctx, userId: string, packId?: string): Promise<Pack[]> {
	const { DB } = ctx.env;
	const filter = packId ? "AND p.id = ?2" : "";
	const params = packId ? [userId, packId] : [userId];
	const [packs, items] = await DB.batch([
		DB.prepare(`SELECT * FROM packs p WHERE p.user_id = ?1 ${filter} ORDER BY p.updated_at DESC`).bind(...params),
		DB.prepare(
			`SELECT pt.pack_id, pt.track_id, pt.position, 0 AS away FROM pack_tracks pt JOIN packs p ON p.id = pt.pack_id
			 WHERE p.user_id = ?1 ${filter}
			 UNION ALL
			 SELECT pd.pack_id, pd.song_id, pd.position, 1 FROM pack_device_songs pd JOIN packs p ON p.id = pd.pack_id
			 JOIN device_songs d ON d.user_id = p.user_id AND d.id = pd.song_id AND d.hidden = 0
			 WHERE p.user_id = ?1 ${filter}
			 ORDER BY 3`,
		).bind(...params),
	]);
	const byPack = new Map<string, { all: string[]; cloud: string[] }>();
	for (const r of items!.results as { pack_id: string; track_id: string; away: number }[]) {
		const list = byPack.get(r.pack_id) ?? { all: [], cloud: [] };
		list.all.push(r.track_id);
		if (!r.away) list.cloud.push(r.track_id);
		byPack.set(r.pack_id, list);
	}
	type PackRow = { id: string; name: string; description: string; cover_key: string | null; created_at: number; updated_at: number };
	return Promise.all(
		(packs!.results as unknown as PackRow[]).map(async (p) => ({
			id: p.id,
			name: p.name,
			description: p.description,
			// Apps from before device-only songs could be in here only know the ones in the cloud.
			trackIds: byPack.get(p.id)?.cloud ?? [],
			order: byPack.get(p.id)?.all ?? [],
			coverUrl: await cover(ctx, p.cover_key),
			createdAt: p.created_at,
			updatedAt: p.updated_at,
		})),
	);
}

export async function loadLibrary(ctx: Ctx, userId: string): Promise<Library> {
	const [tracks, tags, packs, deviceSongs, files] = await Promise.all([loadTracks(ctx, userId), loadTags(ctx.env, userId), loadPacks(ctx, userId), loadDeviceSongs(ctx.env, userId), ctx.env.DB.prepare("SELECT COALESCE(SUM(size_bytes), 0) AS n FROM project_files WHERE user_id = ?").bind(userId).first<{ n: number }>()]);
	return { tracks, tags, packs, deviceSongs, projectBytes: files?.n ?? 0, serverTime: Date.now() };
}

/** Songs in collections that are only on one device. */
async function loadDeviceSongs(env: Env, userId: string): Promise<DeviceSong[]> {
	const { results } = await env.DB.prepare("SELECT id, title, artist, duration_ms, device_id, device_name, hidden FROM device_songs WHERE user_id = ?")
		.bind(userId)
		.all<{ id: string; title: string; artist: string | null; duration_ms: number | null; device_id: string; device_name: string; hidden: number }>();
	return results.map((r) => ({ id: r.id, title: r.title, artist: r.artist, durationMs: r.duration_ms, deviceId: r.device_id, deviceName: r.device_name, ...(r.hidden ? { hidden: true } : {}) }));
}

/** Delete R2 objects in chunks (R2 delete accepts up to 1000 keys). */
export async function deleteObjects(bucket: R2Bucket, keys: (string | null | undefined)[]): Promise<void> {
	const list = keys.filter((k): k is string => !!k);
	for (let i = 0; i < list.length; i += 1000) await bucket.delete(list.slice(i, i + 1000));
}

/** The text and the bullet points of a song's row. */
export const notesOfRow = (t: { notes: string | null; notes_style?: string | null; notes_bullets?: string | null }) =>
	t.notes_bullets == null && t.notes_style === "list" ? { text: "", bullets: t.notes ?? "" } : { text: t.notes ?? "", bullets: t.notes_bullets ?? "" };

function notesJson(t: Parameters<typeof notesOfRow>[0]) {
	const { text, bullets } = notesOfRow(t);
	const list = t.notes_style === "list";
	// `notes` is for apps from before the two were split.
	return { notesText: text, notesBullets: bullets, notesStyle: list ? ("list" as const) : ("text" as const), notes: list ? bullets : text };
}
