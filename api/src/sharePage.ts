import { gridOf, mapTime, stretch } from "../../shared/bars.ts";
import { colors, coverBg, formatDuration, monogram, tints } from "../../shared/design.ts";
import { artistOf, producersOf, type PublicShare, shortKey } from "../../shared/types.ts";
import speed from "../../shared/speed.ts?page";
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
<meta name="robots" content="noindex"><link rel="icon" href="/landing/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="${colors.bg}">
<style>:root{${vars};--c:${tint}}${css}</style></head><body>${body}</body></html>`;

const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
const PLAY = icon("M7 4.5v15l13-7.5z");
const PAUSE = icon("M6 4h4.5v16H6zM13.5 4H18v16h-4.5z");
const DOWN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>`;

const line = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
/** The ones in the app: its ruler, and lucide's zoom and volume. */
const BARS = line("M2.5 6h19M4 6v13M12 6v13M20 6v13M8 6v6M16 6v6");
const MINUS = line("M5 12h14");
const PLUS = line("M5 12h14M12 5v14");
const ZOOM_IN = line("M19 11a8 8 0 1 1-16 0a8 8 0 0 1 16 0M21 21l-4.35-4.35M11 8v6M8 11h6");
const ZOOM_OUT = line("M19 11a8 8 0 1 1-16 0a8 8 0 0 1 16 0M21 21l-4.35-4.35M8 11h6");
const LOOP = line("M9.5 6.5h6a5.5 5.5 0 0 1 0 11h-7a5.5 5.5 0 0 1-4.2-9M12 4 9.5 6.5 12 9");
const SPEED = line("m12 14 4-4M3.34 19a10 10 0 1 1 17.32 0");
const REPEAT = line("m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3");
const FOLLOW = line("M2 12h3M19 12h3M12 2v3M12 19v3M19 12a7 7 0 1 1-14 0a7 7 0 0 1 14 0M15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0");
const SPEAKER = "M11 5 6 9H2v6h4l5 4z";
const LOUD = line(`${SPEAKER}M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14`);
const SOFT = line(`${SPEAKER}M15.5 8.5a5 5 0 0 1 0 7`);
const MUTE = line(`${SPEAKER}M22 9l-6 6M16 9l6 6`);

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
	const own = share.coverUrl ? `<img class="art" id="art" src="${esc(share.coverUrl)}" crossorigin="anonymous" alt="">` : "";
	/** Who made it. Whoever sent the link is only named as that. */
	const madeBy = (t: Song) => {
		const producers = producersOf(t).join(", ");
		return [artistOf(t), producers ? `Produced by ${producers}` : ""].filter(Boolean).join(" · ");
	};
	const named = (label: string, name: string) => `${label} <b>${esc(name)}</b>`;
	const facts = [
		...(list ? [] : [artistOf(first) ? named("By", artistOf(first)!) : "", producersOf(first).length ? named("Produced by", producersOf(first).join(", ")) : ""]),
		...(list
			? [`${share.tracks.length} songs`]
			: share.ab
				? ["Two versions to compare"]
				: [first.bpm ? `${Math.round(first.bpm * 10) / 10} BPM` : "", esc(shortKey(first.key) ?? ""), formatDuration(first.durationMs)]),
	].filter(Boolean);
	const tag = (t: Song) => (t.version ? `<span class="ver">${esc(t.version)}</span>` : "");
	const lufs = share.tracks.map((t) => t.lufs);

	const tools = [
		share.ab
			? `<div class="ab" role="group" aria-label="Which one you hear">${share.tracks.map((t, i) => `<button type="button" aria-pressed="${i === 0}" data-tip="Hear this one from the same bar  ${"AB"[i]}"><b>${"AB"[i]}</b><span>${esc(t.name)}</span></button>`).join("")}</div>`
			: "",
		share.ab && lufs.every((x) => x != null) ? `<button class="match" id="match" type="button" aria-pressed="false" data-tip="Turns the louder one down, so you compare the mix and not the volume">Match volume</button>` : "",
	].join("");
	// Written right under the waveform, at the moment that's playing. What's been said is below that.
	const write = share.allowComments ? `<div class="here" id="write"></div><p class="as" id="as" hidden></p>` : "";
	const comments = `<section class="moments">
<p class="none" id="none">${share.allowComments ? "Nothing yet. Play it and write down what you hear: each comment remembers its moment." : "No comments."}</p><div id="notes"></div></section>`;
	const general = `<section class="general" id="general"${share.allowComments ? "" : " hidden"}><h2>General notes<span id="gcount"></span></h2>
${share.allowComments ? `<div id="gwrite"></div>` : ""}<div id="gnotes"></div></section>`;
	const songs = list
		? `<section class="songs"><h2>Songs<span>${share.tracks.length}</span></h2>${share.tracks
				.map((t, i) => `<button type="button" class="row${i ? "" : " on"}"><span class="n">${i + 1}</span>${art(t)}<span class="t"><span>${esc(t.title)}${tag(t)}</span>${madeBy(t) ? `<small>${esc(madeBy(t))}</small>` : ""}</span><span class="d">${formatDuration(t.durationMs)}</span></button>`)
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
		pack: list,
		/** The collection has a picture of its own, which stays from song to song. */
		ownArt: !!own,
		cover: share.coverUrl,
		createdAt: share.createdAt,
		expiresAt: share.expiresAt,
		icons: { play: PLAY, pause: PAUSE, zoomIn: ZOOM_IN, zoomOut: ZOOM_OUT, loud: LOUD, soft: SOFT, mute: MUTE },
		map: share.ab ? [between(first, share.tracks[1]!), between(share.tracks[1]!, first)] : null,
		tracks: share.tracks.map((t) => ({
			id: t.id,
			versionId: t.versionId,
			title: t.title,
			by: madeBy(t),
			version: t.version,
			durationMs: t.durationMs,
			peaks: t.peaks,
			coverUrl: t.coverUrl,
			streamUrl: t.streamUrl,
			downloadUrl: t.downloadUrl,
			lufs: t.lufs,
			bpm: t.bpm,
			tint: monogram(t.title).tint,
			grid: gridOf(t),
			markers: t.bars?.markers ?? [],
		})),
	};

	return page(
		share.title,
		`<main>
<header class="top"><div class="in"><span class="brand">Pocket</span><p class="sent">Shared by <b>${esc(share.ownerName || "someone")}</b><span id="sent"></span></p></div>
<div class="in hero">${own || art(first, ' id="art"')}<div class="about"><h1>${esc(share.title)}${list ? "" : tag(first)}</h1><p class="by">${facts.join("<i>·</i>")}</p>${list ? `<p class="now"><span id="ti"></span></p>` : ""}
<div class="do"><button class="play" id="pp" type="button" aria-label="Play" data-tip="Play  Space">${PLAY}</button>${first.downloadUrl ? `<a class="btn" id="dl" data-tip="Download the file" href="${esc(first.downloadUrl)}">${DOWN}Download</a>` : ""}</div></div></div></header>
<div class="band"><div class="in"><div class="tools">${tools}
<button class="tool" id="bars" type="button" data-tip="Show or hide the bar lines and numbers" hidden>${BARS}Bars</button>
<button class="tool" id="part" type="button" aria-pressed="false" data-tip="Loop a part of the song">${LOOP}<span>Loop</span></button>
<button class="tool" id="speed" type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="Speed" data-tip="Play it slower or faster">${SPEED}<span>Speed</span></button>
<button class="tool" id="zoom" type="button">${ZOOM_IN}<span>Zoom</span></button>
<div class="step" id="step" role="group" aria-label="Zoom"><button type="button" aria-label="Zoom out">${MINUS}</button><button type="button" aria-label="Show the whole song">1×</button><button type="button" aria-label="Zoom in">${PLUS}</button></div>
<button class="tool away" id="follow" type="button">${FOLLOW}Follow</button>
<span class="end"><button class="tool" id="repeat" type="button" aria-pressed="false" aria-label="Repeat" data-tip="Play the song again when it ends">${REPEAT}<span>Repeat</span></button><span class="vol" id="vol"><button class="tool" id="mute" type="button" aria-label="Mute">${LOUD}</button><input id="level" type="range" min="0" max="1" step="0.01" value="1" aria-label="Volume" data-tip="Volume"></span>
<span class="time" id="tm">0:00 / ${formatDuration(first.durationMs)}</span></span>
<div class="pop" id="pace" role="dialog" aria-label="Speed" hidden><div class="big"><button class="whole" type="button"><b></b></button><label><input type="text" inputmode="decimal" maxlength="6" autocomplete="off" aria-label="BPM">BPM</label><span><button type="button" aria-label="A little slower">${MINUS}</button><button type="button" aria-label="A little faster">${PLUS}</button></span></div><p></p>
<input type="range" min="0" max="1" step="0.001" value="0.5" aria-label="Speed"><div class="ticks"><button type="button">0.5×</button><button type="button" data-tip="Back to how it is">1×</button><button type="button">2×</button></div>
<div class="keep"><span>Keep the pitch<small></small></span><button type="button" role="switch" aria-checked="false" aria-label="Keep the pitch"></button></div></div></div>
<div class="wave"><div class="cv"><canvas id="wf" role="img" aria-label="Waveform"></canvas><div class="loop" id="loop" hidden><i></i>${["Start", "End"].map((x) => `<b role="slider" tabindex="0" aria-label="${x} of the loop" aria-valuenow="0" data-tip="Drag it. It goes from bar to bar; hold Alt to put it anywhere"></b>`).join("")}</div></div><div class="marks" id="parts"></div><div class="marks" id="nums"></div><div class="map away" id="map"><i></i><b></b></div></div>${write}</div></div>
<div class="in"><div class="grid ${showComments ? "two" : "one"}">${showComments ? `${comments}<div class="side">${songs}${general}</div>` : songs}</div></div>
</main>
<div id="tip" role="tooltip"></div>
<script>const D=${JSON.stringify(data).replace(/</g, "\\u003c")};${speed}
${script.replace(/<\/script/gi, "<\\/script")}</script>`,
		[share.ab ? "A/B test" : list ? `${share.tracks.length} songs` : madeBy(first), `Shared by ${share.ownerName}`].filter(Boolean).join(" · "),
		monogram(first.title).tint,
	);
}
