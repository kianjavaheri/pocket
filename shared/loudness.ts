import type { TrackVersion } from "./types";

type Measured = Pick<TrackVersion, "id" | "lufs">;
/** Closer than this, matching wouldn't be heard. */
const WORTH = 0.5;

/**
 * How many dB each version is turned down so they all sound as loud as the quietest one. Never up: that could
 * clip, and would hide that a mix is too quiet. Null when there's nothing to match.
 */
export function matchGains(versions: Measured[]): Record<string, number> | null {
	const known = versions.filter((v) => v.lufs != null && Number.isFinite(v.lufs) && v.lufs > -70);
	if (known.length < 2) return null;
	const low = Math.min(...known.map((v) => v.lufs!));
	const gains = Object.fromEntries(known.map((v) => [v.id, Math.round((low - v.lufs!) * 10) / 10]));
	return Math.min(...Object.values(gains)) <= -WORTH ? gains : null;
}

export const gainOf = (db: number): number => (db < 0 ? 10 ** (db / 20) : 1);
/** "−3.2 dB" (a real minus sign). */
export const dbText = (db: number): string => (db < 0 ? `−${Math.abs(db).toFixed(1)} dB` : "0 dB");
