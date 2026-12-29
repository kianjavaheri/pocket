// Design tokens shared by the app and server-rendered pages (share links).

export const colors = {
	bg: "#0A0A0B",
	/** Desktop sidebar and player bar. The desktop app has its own shades: app/src/theme.ts. */
	panel: "#0F0F11",
	surface: "#161618",
	surfaceHigh: "#1F1F22",
	hover: "#1A1A1D",
	border: "#222226",
	text: "#F4F2EC",
	textDim: "#8E8C88",
	textFaint: "#5C5B58",
	accent: "#F2EFE6", // the cream "+" button
	accentText: "#111111",
	danger: "#F07A6E",
	/** A toggle that's switched on (shuffle), and the song that's playing in a list. */
	on: "#F5B946",
} as const;

/** Muted tints for monogram covers and tag dots — readable on the dark background. */
export const tints = ["#8B7CF6", "#E879B9", "#F08A7E", "#F2B880", "#9FD8A4", "#7CC4E8", "#C3A6F2", "#E8D27C"] as const;

/** Stable small hash so a title always maps to the same tint. */
export function hashString(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

export function monogram(title: string): { letter: string; tint: string } {
	const letter = (title.match(/[\p{L}\p{N}]/u)?.[0] ?? "#").toUpperCase();
	return { letter, tint: tints[hashString(title.toLowerCase()) % tints.length]! };
}

/** Behind that letter: a little of the tint over the page's color. Solid, so it's the same wherever the cover is. */
export function coverBg(tint: string, page: string = colors.bg): string {
	const STRENGTH = 0x24 / 0xff;
	const at = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
	const [r, g, b] = [1, 3, 5].map((i) => Math.round(at(tint, i) * STRENGTH + at(page, i) * (1 - STRENGTH)));
	return `rgb(${r}, ${g}, ${b})`;
}

/** Letters on a color: dark on a light one, light on a dark one. */
export function inkOn(color: string): string {
	const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) || 0);
	return (r * 299 + g * 587 + b * 114) / 1000 > 125 ? colors.accentText : "#FFFFFF";
}

export function formatDuration(ms: number | null | undefined): string {
	if (ms == null) return "";
	const s = Math.round(ms / 1000);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(s % 60).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
