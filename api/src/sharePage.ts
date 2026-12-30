import { gridOf, mapTime, stretch } from "../../shared/bars.ts";
import { colors, coverBg, formatDuration, monogram, tints } from "../../shared/design.ts";
import { type PublicShare, shortKey } from "../../shared/types.ts";
import css from "./share/page.css?raw";
import script from "./share/page.js?raw";

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export type SharePageState =
	| { state: "ok"; share: PublicShare; key: string; token: string }
	| { state: "locked"; token: string; wrong: boolean }
	| { state: "gone" };

const vars = Object.entries({
	bg: colors.bg,
	surface: colors.surface,
	high: colors.surfaceHigh,
	border: colors.border,
	text: colors.text,
	dim: colors.textDim,
	faint: colors.textFaint,
	accent: colors.accent,
	"accent-text": colors.accentText,
	danger: colors.danger,
	on: colors.on,
})
	.map(([k, v]) => `--${k}:${v}`)
	.join(";");

const page = (title: string, body: string, sub = "", tint = "#8A8A90") => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · Pocket</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(sub)}"><meta property="og:site_name" content="Pocket">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${colors.bg}">
<style>:root{${vars};--c:${tint}}${css}</style></head><body>${body}</body></html>`;

const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
const PLAY = icon("M7 4.5v15l13-7.5z");
const PAUSE = icon("M6 4h4.5v16H6zM13.5 4H18v16h-4.5z");
const DOWN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>`;

type Song = PublicShare["tracks"][number];
const MAP_STEP = 0.25;
/** Where every moment of one song is in the other one. The page gets it as a list, so there's one place that knows how. */
function between(from: Song, to: Song) {
	const steps = Math.min(8000, Math.ceil((from.durationMs ?? 0) / 1000 / MAP_STEP) + 2);
	return { at: Array.from({ length: steps }, (_, i) => Math.round(mapTime(i * MAP_STEP, from, to) * 1000) / 1000), speed: stretch(from, to) };
}

/** Standalone player page for share links — works in any browser, no app needed. */
export function renderSharePage(p: SharePageState): string {
	if (p.state === "gone") return page("Link unavailable", `<main class="center"><h1>This link isn’t available</h1><p>It may have expired or been turned off.</p></main>`);
	if (p.state === "locked") {
		return page(
			"Password required",
			`<main class="center"><h1>Enter the password</h1><p>Whoever sent you this link has it.</p>
<form method="post" action="/s/${esc(p.token)}"><input type="password" name="password" placeholder="Password" aria-label="Password" autofocus autocomplete="current-password">
${p.wrong ? `<div class="err" role="alert">That password isn’t right.</div>` : ""}<button class="send" type="submit">Listen</button></form></main>`,
		);
	}

	const { share } = p;
	const first = share.tracks[0]!;
	const list = share.kind === "pack" && share.tracks.length > 1;
	const art = (t: Song, id = "") => {
		if (t.coverUrl) return `<img class="art"${id} src="${esc(t.coverUrl)}" crossorigin="anonymous" alt="">`;
		const m = monogram(t.title);
		return `<div class="art mono"${id} style="color:${m.tint};background:${coverBg(m.tint)}">${esc(m.letter)}</div>`;
	};
	const facts = [
		`by <b>${esc(share.ownerName)}</b>`,
		...(list
			? [`${share.tracks.length} songs`]
			: share.ab
				? ["Two versions to compare"]
				: [first.bpm ? `${Math.round(first.bpm * 10) / 10} BPM` : "", esc(shortKey(first.key) ?? ""), formatDuration(first.durationMs)]),
	].filter(Boolean);
	const lufs = share.tracks.map((t) => t.lufs);

	const tools = [
		share.ab
			? `<div class="ab" role="group" aria-label="Which one you hear">${share.tracks.map((t, i) => `<button type="button" aria-pressed="${i === 0}" title="Key ${"AB"[i]}"><b>${"AB"[i]}</b><span>${esc(t.name)}</span></button>`).join("")}</div>`
			: "",
		share.ab && lufs.every((x) => x != null) ? `<button class="match" id="match" type="button" aria-pressed="false" title="Turns the louder one down, so you compare the mix and not the volume">Match volume</button>` : "",
	].join("");
	const comments = `<section><h2>Comments<span id="count"></span></h2>
${share.allowComments ? `<div id="write"></div><p class="as" id="as" hidden></p>` : ""}
<p class="none" id="none">${share.allowComments ? "Nothing here yet. Play it and write down what you hear: a comment remembers its moment." : "No comments."}</p><div id="notes"></div></section>`;
	const songs = list
		? `<section><h2>Songs<span>${share.tracks.length}</span></h2>${share.tracks
				.map((t, i) => `<button type="button" class="row${i ? "" : " on"}"><span class="n">${i + 1}</span>${art(t)}<span class="t">${esc(t.title)}</span><span class="d">${formatDuration(t.durationMs)}</span></button>`)
				.join("")}</section>`
		: "";
	const showComments = share.allowComments || share.showNotes;

	const data = {
		token: p.token,
		key: p.key,
		owner: share.ownerName || "Owner",
		ab: share.ab,
		comments: share.allowComments,
		tints,
		icons: { play: PLAY, pause: PAUSE },
		map: share.ab ? [between(first, share.tracks[1]!), between(share.tracks[1]!, first)] : null,
		tracks: share.tracks.map((t) => ({
			id: t.id,
			versionId: t.versionId,
			title: t.title,
			durationMs: t.durationMs,
			peaks: t.peaks,
			coverUrl: t.coverUrl,
			streamUrl: t.streamUrl,
			downloadUrl: t.downloadUrl,
			lufs: t.lufs,
			tint: monogram(t.title).tint,
			grid: gridOf(t),
			markers: t.bars?.markers ?? [],
		})),
	};

	return page(
		share.title,
		`<main>
<header class="top"><div class="in"><span class="brand">Pocket</span></div>
<div class="in hero">${art(first, ' id="art"')}<div class="about"><h1>${esc(share.title)}</h1><p class="by">${facts.join("<i>·</i>")}</p>${list ? `<p class="now" id="ti">${esc(first.title)}</p>` : ""}
<div class="do"><button class="play" id="pp" type="button" aria-label="Play">${PLAY}</button>${first.downloadUrl ? `<a class="btn" id="dl" href="${esc(first.downloadUrl)}">${DOWN}Download</a>` : ""}</div></div></div></header>
<div class="band"><div class="in"><div class="tools">${tools}<span class="time" id="tm">0:00 / ${formatDuration(first.durationMs)}</span></div>
<div class="wave"><canvas id="wf" role="img" aria-label="Waveform"></canvas><div class="marks" id="parts"></div><div class="marks" id="nums"></div></div></div></div>
<div class="in"><div class="grid ${songs && showComments ? "two" : "one"}">${showComments ? comments : ""}${songs}</div></div>
</main>
<script>const D=${JSON.stringify(data).replace(/</g, "\\u003c")};
${script.replace(/<\/script/gi, "<\\/script")}</script>`,
		`${share.ab ? "A/B test" : list ? `${share.tracks.length} songs` : "A song"} by ${share.ownerName}`,
		monogram(first.title).tint,
	);
}
