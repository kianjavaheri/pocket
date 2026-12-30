// The script of a shared song's page. It goes into the page as it is, so: plain JavaScript, with `D` (sharePage.ts) in front.
(() => {
	const T = D.tracks;
	const $ = (id) => document.getElementById(id);
	const make = (tag, className, text) => {
		const e = document.createElement(tag);
		if (className) e.className = className;
		if (text != null) e.textContent = text;
		return e;
	};
	const fmt = (s) => {
		s = Math.max(0, Math.floor(s || 0));
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
	};
	const store = {
		get(k) {
			try {
				return localStorage.getItem(k);
			} catch {
				return null;
			}
		},
		set(k, v) {
			try {
				localStorage.setItem(k, v);
			} catch {
				// Private windows may not keep anything.
			}
		},
	};

	// ------------------------------------------------------------ the link: since when, and how long still

	const sent = () => {
		const day = new Date(D.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
		const left = D.expiresAt == null ? null : D.expiresAt - Date.now();
		const some = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
		const min = Math.ceil(left / 60000);
		const until = left <= 0 ? "The link has expired" : `Expires in ${min < 60 ? `${min} min` : min < 48 * 60 ? some(Math.round(min / 60), "hour") : some(Math.round(min / 1440), "day")}`;
		$("sent").textContent = ` on ${day}${left == null ? "" : ` · ${until}`}`;
		$("sent").title = D.expiresAt == null ? "" : new Date(D.expiresAt).toLocaleString();
	};
	sent();
	setInterval(sent, 30000);

	// ------------------------------------------------------------ playing

	let cur = 0;
	/** An A/B link plays both from the start, so going from one to the other is instant. */
	const players = D.ab ? T.map((t) => Object.assign(new Audio(t.streamUrl), { preload: "auto" })) : [Object.assign(new Audio(), { preload: "metadata" })];
	const on = () => players[D.ab ? cur : 0];
	const dur = () => (Number.isFinite(on().duration) && on().duration) || (T[cur].durationMs || 0) / 1000;
	/** Where to go once it's known how long it is. */
	const seek = (t) => {
		const a = on();
		if (a.readyState) a.currentTime = Math.min(Math.max(0, t), Math.max(0, dur() - 0.05));
		else a.addEventListener("loadedmetadata", () => (a.currentTime = t), { once: true });
		show();
	};
	const play = () => on().play().catch(() => {});
	const toggle = () => (on().paused ? play() : on().pause());

	/** The same bar in the other one: worked out ahead, a value for every quarter of a second (with the tempo from there on). */
	const across = (t) => {
		const { at, speed } = D.map[cur];
		const i = Math.min(at.length - 1, Math.floor(t * 4));
		return at[i] + (t - i / 4) * speed;
	};
	function hear(i, t) {
		if (i === cur) return t == null ? undefined : seek(t);
		if (D.ab) {
			const from = on();
			const playing = !from.paused;
			const to = t ?? across(from.currentTime);
			cur = i;
			seek(to);
			if (playing) {
				play();
				from.pause();
			}
			document.querySelectorAll(".ab button").forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
		} else {
			const playing = !on().paused;
			cur = i;
			on().src = T[i].streamUrl;
			if (t != null) seek(t);
			if (playing || t == null) play();
			document.querySelectorAll(".row").forEach((r, j) => r.classList.toggle("on", j === i));
			title();
			$("art").replaceWith(Object.assign(document.querySelectorAll(".row .art")[i].cloneNode(true), { id: "art" }));
			tint();
		}
		const dl = $("dl");
		if (dl) dl.href = T[i].downloadUrl;
		look(D.ab ? from : 0, D.ab ? span : 1);
		if (overall && about == null) overall.text.placeholder = hint();
	}
	const title = () => {
		if (!D.pack) return;
		const t = T[cur];
		$("ti").replaceChildren(t.title);
		if (t.version) $("ti").append(make("span", "ver", t.version));
		if (t.by) $("ti").append(make("small", "", t.by));
	};
	title();
	for (const a of players) {
		a.onplay = a.onpause = () => {
			const quiet = on().paused;
			$("pp").innerHTML = quiet ? D.icons.play : D.icons.pause;
			$("pp").setAttribute("aria-label", quiet ? "Play" : "Pause");
			if (!quiet) requestAnimationFrame(run);
		};
		a.onloadedmetadata = () => a === on() && (ruler(), show());
		a.ontimeupdate = () => a === on() && show();
		a.onended = () => !D.ab && cur < T.length - 1 && (hear(cur + 1), play());
	}
	const run = () => {
		show();
		if (!on().paused) requestAnimationFrame(run);
	};
	if (!D.ab) on().src = T[0].streamUrl;
	$("pp").onclick = toggle;
	document.querySelectorAll(".row").forEach((r, i) => (r.onclick = () => (i === cur ? toggle() : hear(i))));
	document.querySelectorAll(".ab button").forEach((b, i) => (b.onclick = () => hear(i)));
	addEventListener("keydown", (e) => {
		const field = e.target.closest?.("input");
		if (e.metaKey || e.ctrlKey || e.altKey || (field && (field.type !== "range" || e.code !== "Space"))) return;
		if (e.code === "Space") toggle();
		else if (e.key === "ArrowLeft") seek(on().currentTime - 5);
		else if (e.key === "ArrowRight") seek(on().currentTime + 5);
		else if (D.ab && /^[ab]$/i.test(e.key)) hear(e.key.toLowerCase() === "a" ? 0 : 1);
		else return;
		e.preventDefault();
	});

	// An iPhone doesn't let a page change the volume: its own buttons do that.
	const test = new Audio();
	test.volume = 0.5;
	const canVolume = test.volume === 0.5;
	let vol = Math.min(1, Math.max(0, Number(store.get("pocket.volume") ?? 1) || 0)) || 1;
	let muted = false;
	/** Matching turns one of an A/B link's two down. */
	const quieter = [1, 1];
	const level = $("level");
	const loudness = () => {
		const v = muted ? 0 : vol;
		players.forEach((a, i) => (a.volume = v * quieter[i]));
		level.value = v;
		level.style.setProperty("--at", `${v * 100}%`);
		$("mute").innerHTML = !v ? D.icons.mute : v < 0.5 ? D.icons.soft : D.icons.loud;
		$("mute").setAttribute("aria-label", v ? "Mute" : "Unmute");
		$("mute").title = v ? "Mute" : "Unmute";
	};
	level.oninput = () => {
		// All the way down is quiet, and the speaker brings back what it was.
		muted = !Number(level.value);
		if (!muted) vol = Number(level.value);
		store.set("pocket.volume", vol);
		loudness();
	};
	$("mute").onclick = () => {
		muted = !muted;
		loudness();
	};
	$("vol").hidden = !canVolume;
	loudness();

	// Matching the volume is only ever done when it's asked for, and says what it did.
	const match = $("match");
	if (match) {
		const [a, b] = T.map((t) => t.lufs);
		const off = Math.abs(a - b);
		const loud = a > b ? 0 : 1;
		let matched = false;
		match.onclick = () => {
			matched = !matched;
			quieter[loud] = matched ? 10 ** (-off / 20) : 1;
			loudness();
			match.setAttribute("aria-pressed", String(matched));
			match.textContent = !matched ? "Match volume" : off < 0.1 ? "Volume matched: they’re equally loud" : `Volume matched · ${"AB"[loud]} −${off.toFixed(1)} dB`;
		};
		match.hidden = !canVolume;
	}

	// ------------------------------------------------------------ the waveform

	const wf = $("wf");
	const map = $("map");
	let drag = null;
	let hover = null;
	let notes = [];

	/** Bar lines and numbers, as in the app: without them everything is in minutes. */
	let barsOn = store.get("pocket.bars") !== "0";
	const grid = (t = T[cur]) => (barsOn ? t.grid : null);
	/** (As in shared/bars.ts: this close before a line counts as on it.) */
	const NEAR = 0.03;
	const barAt = (g, s) => Math.floor((s - g.start + NEAR) / g.bar) + 1;
	/** "bar 22" or "0:39", or from one to another. */
	const place = (t, from, to) => {
		const g = grid(t);
		if (!g) return fmt(from) + (to == null ? "" : `–${fmt(to)}`);
		const a = barAt(g, from);
		const b = to == null ? a : Math.max(a, Math.ceil((to - g.start - NEAR) / g.bar));
		return b > a ? `bars ${a}–${b}` : `bar ${a}`;
	};
	$("bars").onclick = () => {
		barsOn = !barsOn;
		store.set("pocket.bars", barsOn ? "1" : "0");
		ruler();
		paint();
		show();
	};

	/** The part of the song that's shown, 0 to 1. */
	let from = 0;
	let span = 1;
	const CLOSEST = 3; // seconds
	const out = (f) => from + f * span;
	const look = (f, s) => {
		span = s > 0.995 ? 1 : s;
		from = Math.min(1 - span, Math.max(0, f));
		const on = span < 1;
		$("zoom").setAttribute("aria-pressed", String(on));
		$("zoom").innerHTML = `${on ? D.icons.zoomOut : D.icons.zoomIn}<span>${on ? `${(1 / span).toFixed(1).replace(/\.0$/, "")}×` : "Zoom"}</span>`;
		$("zoom").title = on ? "Show the whole song" : "Zoom in. Or pinch, or hold Ctrl or ⌘ and scroll";
		map.hidden = !on;
		if (on) closer(T[cur]);
		ruler();
		show();
	};
	/** `by` times closer, with what's at `f` (0 to 1 across what's shown) staying where it is. */
	const zoom = (by, f) => {
		if (dur() < CLOSEST * 1.5) return;
		const s = Math.min(1, Math.max(CLOSEST / dur(), span / by));
		look(from + (span - s) * f, s);
	};
	const slide = (by) => span < 1 && look(from + by * span, span);
	$("zoom").onclick = () => (span < 1 ? look(0, 1) : look((on().currentTime || 0) / (dur() || 1) - 0.125, Math.min(1, Math.max(0.25, CLOSEST / (dur() || 1)))));

	/**
	 * Close up, the 200 points that come with a song are too few: then the sound itself is measured, once, a hundred times a
	 * second. Not for very long ones, which wouldn't fit in a phone's memory.
	 */
	async function closer(t) {
		if (t.fine !== undefined || dur() > 900) return;
		t.fine = null;
		try {
			const file = await (await fetch(t.streamUrl)).arrayBuffer();
			const audio = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(file);
			const step = audio.sampleRate / 100;
			const fine = new Float32Array(Math.ceil(audio.length / step));
			let top = 1e-6;
			for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) {
				const x = audio.getChannelData(c);
				for (let b = 0; b < fine.length; b++) {
					for (let i = Math.floor(b * step), end = Math.min(x.length, Math.floor((b + 1) * step)); i < end; i++) fine[b] = Math.max(fine[b], Math.abs(x[i]));
					top = Math.max(top, fine[b]);
				}
			}
			t.fine = fine.map((v) => v / top);
			draw();
		} catch {
			// The summary will do.
		}
	}

	let before = 0;
	function show() {
		const at = drag != null ? drag * dur() : on().currentTime;
		// Zoomed in it goes along with the song, a page at a time; not after someone who's looking somewhere else.
		if (span < 1 && drag == null && dur()) {
			const [now, was] = [at / dur(), before / dur()];
			const seen = (f) => f >= from - 1e-4 && f <= from + span;
			const jumped = Math.abs(at - before) > 1.2;
			before = at;
			if (!seen(now) && (jumped || seen(was))) return look(now - span * (jumped ? 0.3 : 0.06), span);
		} else before = at;
		$("tm").textContent = `${grid() ? `Bar ${barAt(grid(), at)}  ·  ` : ""}${fmt(at)} / ${fmt(dur())}`;
		draw();
		spot();
	}
	function draw() {
		const d = devicePixelRatio || 1;
		const [w, h] = [wf.clientWidth, wf.clientHeight];
		if (wf.width !== Math.round(w * d) || wf.height !== Math.round(h * d)) [wf.width, wf.height] = [Math.round(w * d), Math.round(h * d)];
		const c = wf.getContext("2d");
		c.setTransform(d, 0, 0, d, 0, 0);
		c.clearRect(0, 0, w, h);
		const t = T[cur];
		const long = dur();
		const mid = (h - 10) / 2;
		const x = (f) => ((f - from) / span) * w;
		if (grid() && long) {
			c.fillStyle = "rgba(255,255,255,.09)";
			for (const n of bars(t, long, w, 16)) c.fillRect(Math.round(x((t.grid.start + (n - 1) * t.grid.bar) / long)), 0, 1, h - 10);
		}
		const p = span < 1 && t.fine ? t.fine : t.peaks?.length ? t.peaks : Array.from({ length: 120 }, () => 0.12);
		const at = drag ?? (long ? on().currentTime / long : 0);
		// Every line stands for a fixed bit of the song, so they stay the same while it moves along.
		const all = Math.max(1, Math.floor(w / 4.5 / span));
		for (let i = Math.max(0, Math.floor(from * all) - 1); i < all; i++) {
			const left = x(i / all);
			if (left > w) break;
			// The loudest of what this line stands for.
			let v = 0;
			for (let k = Math.floor((i / all) * p.length); k < Math.max(Math.floor((i / all) * p.length) + 1, Math.floor(((i + 1) / all) * p.length)); k++) v = Math.max(v, p[k] || 0);
			const tall = Math.max(3, v * (h - 12));
			c.fillStyle = i / all < at ? "#F2EFE6" : hover != null && i / all < out(hover) ? "rgba(255,255,255,.42)" : "rgba(255,255,255,.26)";
			c.beginPath();
			c.roundRect(left, mid - tall / 2, 2.6, tall, 1.3);
			c.fill();
		}
		if (!long) return;
		if (span < 1) {
			const [part, head] = map.children;
			part.style.left = `${from * 100}%`;
			part.style.width = `max(14px, ${span * 100}%)`;
			head.style.left = `${at * 100}%`;
		}
		c.fillStyle = "#F5B946";
		for (const m of notes) {
			if (m.parentId || m.general || m.versionId !== t.versionId) continue;
			const [a, b] = [x(m.atMs / 1000 / long), m.endMs ? x(m.endMs / 1000 / long) : null];
			if ((b ?? a) < -3 || a > w + 3) continue;
			const dot = span < 1 ? a : Math.min(w - 3, Math.max(3, a));
			if (b != null) {
				c.globalAlpha = 0.45;
				c.fillRect(dot, h - 4.25, Math.max(0, b - dot), 2.5);
				c.globalAlpha = 1;
			}
			c.beginPath();
			c.arc(dot, h - 3, 3, 0, 7);
			c.fill();
		}
	}
	/** The bars to draw, thinned out so they're `gap` apart: 1, 5, 9… Only those that are shown. */
	function bars({ grid }, long, w, gap) {
		const step = [1, 2, 4, 8, 16, 32, 64, 128].find((s) => (s * grid.bar * w) / (long * span) >= gap);
		const [a, b] = [Math.max(0, from * long), Math.min(long, (from + span) * long)];
		const list = [];
		if (step) for (let n = Math.ceil((a - grid.start - 0.001) / grid.bar / step) * step + 1; grid.start + (n - 1) * grid.bar <= b; n += step) list.push(n);
		return list;
	}
	function ruler() {
		const t = T[cur];
		const long = dur();
		const w = wf.clientWidth;
		const parts = $("parts");
		const nums = $("nums");
		$("bars").hidden = !t.grid;
		$("bars").setAttribute("aria-pressed", String(barsOn));
		parts.replaceChildren();
		nums.replaceChildren();
		if (!long) return;
		const x = (s) => ((s / long - from) / span) * w;
		const named = (t.markers ?? []).filter((m) => m.name && m.atMs / 1000 < long);
		named.forEach((m, i) => {
			// The one that's playing at the left edge keeps its name there.
			const left = Math.max(0, x(m.atMs / 1000));
			const room = Math.min(w, i + 1 < named.length ? x(named[i + 1].atMs / 1000) : w) - left - 6;
			if (room < 18) return;
			const b = make("button", "", m.name);
			b.style.cssText = `left:${left}px;max-width:${room}px`;
			b.onclick = () => seek(m.atMs / 1000);
			parts.append(b);
		});
		if (!grid()) return;
		for (const n of bars(t, long, w, 44)) {
			const left = x(t.grid.start + (n - 1) * t.grid.bar);
			if (left > w - 14) continue;
			const e = make("span", "", n);
			e.style.left = `${left}px`;
			nums.append(e);
		}
	}
	const fracOf = (e, box = wf) => {
		const r = box.getBoundingClientRect();
		return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
	};
	// One finger (or the mouse) goes somewhere in the song, two zoom.
	const down = new Map();
	let two = null;
	const pair = () => {
		const [a, b] = [...down.values()];
		return { apart: Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), clientX: (a.clientX + b.clientX) / 2 };
	};
	wf.onpointerdown = (e) => {
		if (e.button) return;
		wf.setPointerCapture(e.pointerId);
		down.set(e.pointerId, e);
		if (down.size === 2) {
			drag = null;
			two = pair();
		} else if (down.size === 1) drag = out(fracOf(e));
		show();
	};
	wf.onpointermove = (e) => {
		hover = e.pointerType === "mouse" ? fracOf(e) : null;
		if (down.has(e.pointerId)) down.set(e.pointerId, e);
		if (two && down.size === 2) {
			const now = pair();
			zoom(now.apart / two.apart, fracOf(now));
			slide((two.clientX - now.clientX) / wf.clientWidth);
			two = now;
			return;
		}
		if (drag != null) drag = out(fracOf(e));
		show();
	};
	wf.onpointerleave = () => {
		hover = null;
		draw();
	};
	wf.onpointercancel = wf.onpointerup = (e) => {
		down.delete(e.pointerId);
		if (!down.size) two = null;
		if (drag == null) return;
		drag = null;
		if (e.type === "pointerup") seek(out(fracOf(e)) * dur());
		else show();
	};
	const box = wf.parentElement;
	box.addEventListener(
		"wheel",
		(e) => {
			const px = e.deltaMode === 1 ? 16 : 1;
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault();
				// A trackpad sends many small steps, a wheel a few big ones.
				const by = Math.max(-60, Math.min(60, e.deltaY * px));
				zoom(Math.exp(-by * (Math.abs(by) < 20 ? 0.012 : 0.006)), fracOf(e));
			} else if (span < 1 && (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey)) {
				e.preventDefault();
				slide(((e.deltaX || e.deltaY) * px) / wf.clientWidth);
			}
		},
		{ passive: false },
	);
	// Safari has events of its own for two fingers on a trackpad. (On a screen the ones above do it.)
	let scale = 1;
	box.addEventListener("gesturestart", (e) => {
		e.preventDefault();
		scale = 1;
	});
	box.addEventListener("gesturechange", (e) => {
		e.preventDefault();
		if (down.size) return;
		zoom(e.scale / scale, fracOf(e));
		scale = e.scale;
	});
	let grabbed = null;
	map.onpointerdown = (e) => {
		if (e.button) return;
		map.setPointerCapture(e.pointerId);
		grabbed = fracOf(e, map);
		// Beside it: it comes to the finger first.
		if (grabbed < from || grabbed > from + span) look(grabbed - span / 2, span);
	};
	map.onpointermove = (e) => {
		if (grabbed == null) return;
		const f = fracOf(e, map);
		look(from + f - grabbed, span);
		grabbed = f;
	};
	map.onpointerup = map.onpointercancel = () => (grabbed = null);
	new ResizeObserver(() => {
		ruler();
		draw();
	}).observe(wf);

	// ------------------------------------------------------------ the color of the cover (as in the app: coverColor.ts)

	const mainColor = (px) => {
		const bins = Array.from({ length: 13 }, () => ({ weight: 0, sum: [0, 0, 0] }));
		for (let i = 0; i < px.length; i += 4) {
			if (px[i + 3] < 128) continue;
			const c = [px[i], px[i + 1], px[i + 2]];
			const [max, min] = [Math.max(...c), Math.min(...c)];
			const chroma = (max - min) / 255;
			const d = max - min || 1;
			const hue = max === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
			const bin = bins[chroma < 0.08 ? 12 : Math.floor(hue * 2) % 12];
			const weight = chroma < 0.08 ? 0.03 : chroma * chroma + 0.02;
			bin.weight += weight;
			c.forEach((v, j) => (bin.sum[j] += v * weight));
		}
		const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
		const c = best.sum.map((v) => v / (best.weight || 1));
		const [max, min] = [Math.max(...c), Math.min(...c)];
		if (max - min < 14) return "#8A8A90";
		const mid = (max + min) / 2;
		const spread = Math.min(1, ((max - min) / 255 / (1 - Math.abs((2 * mid) / 255 - 1) || 1)) * 1.1);
		const reach = Math.min(0.75, Math.max(0.3, spread)) * (1 - Math.abs(2 * 0.66 - 1)) * 255;
		return `rgb(${c.map((v) => Math.round(Math.max(0, Math.min(255, 0.66 * 255 + ((v - mid) / (max - min)) * reach)))).join(",")})`;
	};
	async function tint() {
		const t = T[cur];
		let color = t.tint;
		if (t.coverUrl) {
			try {
				const img = $("art");
				await img.decode();
				const cv = Object.assign(document.createElement("canvas"), { width: 32, height: 32 });
				const g = cv.getContext("2d", { willReadFrequently: true });
				g.drawImage(img, 0, 0, 32, 32);
				color = mainColor(g.getImageData(0, 0, 32, 32).data);
			} catch {
				// Then the letter's color will do.
			}
		}
		if (t === T[cur]) document.documentElement.style.setProperty("--c", color);
	}
	tint();

	// ------------------------------------------------------------ comments

	const list = $("notes");
	const MINE = `pocket.comments.${D.token}`;
	const mine = JSON.parse(store.get(MINE) || "[]");
	let me = store.get("pocket.name") || "";
	const post = (path, body) =>
		fetch(`/api/public/shares/${D.token}/${path}`, { method: "POST", headers: { "content-type": "application/json", "x-share-key": D.key }, body: JSON.stringify(body) }).then(async (r) => {
			const data = await r.json().catch(() => ({}));
			if (!r.ok) throw new Error(data.message || "That didn’t work. Try again.");
			return data;
		});
	const ago = (ms) => {
		const min = Math.floor((Date.now() - ms) / 60000);
		if (min < 1) return "just now";
		if (min < 60) return `${min} min ago`;
		if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
		const d = Math.floor(min / 1440);
		return d < 30 ? `${d} ${d === 1 ? "day" : "days"} ago` : new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
	};
	const TINTS = D.tints;
	const face = (name) => {
		let h = 0;
		for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
		const color = TINTS[h % TINTS.length];
		const e = make("span", "face", ([...name][0] || "?").toUpperCase());
		e.style.cssText = `color:${color};background:${color}29`;
		return e;
	};

	/** A box to write in: at the top, and under a comment to answer it. */
	function writer({ hint, button, send, at }) {
		const box = make("form", "write");
		const line = make("div", "line");
		const text = Object.assign(make("input"), { maxLength: 1000, placeholder: hint, autocomplete: "off" });
		text.setAttribute("aria-label", hint);
		const go = Object.assign(make("button", "send", button), { type: "submit", disabled: true });
		if (at) line.append(at);
		line.append(text, go);
		const who = make("div", "line who");
		const name = Object.assign(make("input"), { maxLength: 60, placeholder: "So they know who it’s from", autocomplete: "name" });
		const label = make("label", "", "Your name");
		label.append(name);
		label.style.cssText = "display:flex;align-items:center;gap:10px;flex:1";
		who.append(label);
		who.hidden = true;
		const err = make("div", "err");
		box.append(line, who, err);
		const ready = () => {
			go.disabled = !text.value.trim() || (!me && !name.value.trim());
			// Asked for once, when there's something to say.
			if (text.value.trim()) who.hidden = !!me;
		};
		text.oninput = name.oninput = ready;
		box.onsubmit = async (e) => {
			e.preventDefault();
			ready();
			if (go.disabled) return who.hidden || name.focus();
			const as = me || name.value.trim();
			go.disabled = true;
			err.textContent = "";
			try {
				const { id } = await send(text.value.trim(), as);
				me = as;
				store.set("pocket.name", me);
				mine.push(id);
				store.set(MINE, JSON.stringify(mine.slice(-200)));
				text.value = "";
				who.hidden = true;
				signed();
				await load();
			} catch (x) {
				err.textContent = x.message;
				ready();
			}
		};
		return { box, text };
	}

	const at = make("span", "at", "0:00");
	/** The moment it's about: when you started writing. */
	let held = null;
	const spot = () => {
		at.textContent = held ? place(T[held.i], held.t) : place(T[cur], on().currentTime);
	};
	const signed = () => {
		const as = $("as");
		if (!as) return;
		as.hidden = !me;
		as.replaceChildren(`Commenting as ${me} · `);
		const b = make("button", "", "Change");
		b.type = "button";
		b.onclick = () => {
			me = "";
			as.hidden = true;
			$("write").querySelector("input").dispatchEvent(new Event("input"));
			$("write").querySelector(".who").hidden = false;
			$("write").querySelector(".who input").focus();
		};
		as.append(b);
	};
	/** General notes: about the song that was on when you started writing. */
	let about = null;
	const hint = () => (D.pack ? `Anything about “${T[about ?? cur].title}”` : "Anything about the whole song");
	const overall = $("gwrite")
		? writer({
				hint: hint(),
				button: "Send",
				send: async (body, name) => {
					const t = T[about ?? cur];
					const r = await post("comments", { trackId: t.id, versionId: t.versionId, general: true, name, body });
					about = null;
					return r;
				},
			})
		: null;
	if (overall) {
		overall.text.addEventListener("input", () => {
			about = overall.text.value ? (about ?? cur) : null;
			overall.text.placeholder = hint();
		});
		$("gwrite").append(overall.box);
	}
	if ($("write")) {
		const w = writer({
			hint: "Comment on this moment",
			button: "Send",
			at,
			send: async (body, name) => {
				const h = held ?? { t: on().currentTime, i: cur };
				const r = await post("comments", { trackId: T[h.i].id, versionId: T[h.i].versionId, atMs: Math.round(h.t * 1000), name, body });
				held = null;
				return r;
			},
		});
		w.text.addEventListener("input", () => {
			held = !w.text.value ? null : (held ?? { t: on().currentTime, i: cur });
			spot();
		});
		$("write").append(w.box);
		signed();
	}

	let answering = null;
	function one(n, root) {
		const e = make("div", "note");
		const name = n.author ?? D.owner;
		const right = make("div");
		const head = make("div", "head");
		head.append(make("b", "", mine.includes(n.id) ? "You" : name));
		if (n.author == null) head.append(make("small", "", "Owner"));
		if (!root) {
			const i = T.findIndex((t) => t.versionId === n.versionId);
			if (!n.general) {
				const b = make("button", "spot", (D.ab ? `${"AB"[i]} · ` : D.pack ? `${T[i].title} · ` : "") + place(T[i], n.atMs / 1000, n.endMs ? n.endMs / 1000 : null));
				b.title = "Play from here";
				b.onclick = () => {
					hear(i, n.atMs / 1000);
					play();
				};
				head.append(b);
			} else if (D.pack) head.append(make("span", "on", T.find((t) => t.id === n.trackId)?.title ?? ""));
		}
		head.append(make("time", "", ago(n.createdAt)));
		right.append(head, make("div", "said", n.body));
		if (D.comments && !root) {
			const b = make("button", "answer", "Reply");
			b.onclick = () => {
				answering = answering === n.id ? null : n.id;
				paint();
				replyBox()?.focus();
			};
			right.append(b);
		}
		e.append(face(name), right);
		return e;
	}
	const whole = $("gnotes");
	const replyBox = () => document.querySelector(".answers .write input");
	function paint() {
		if (!list) return;
		const typed = replyBox()?.value;
		const [here, general] = [notes.filter((n) => !n.general), notes.filter((n) => n.general)];
		$("count").textContent = here.length || "";
		$("gcount").textContent = general.length || "";
		$("none").hidden = !!here.length;
		$("general").hidden = !D.comments && !general.length;
		list.replaceChildren(...threads(here, typed));
		whole.replaceChildren(...threads(general, typed));
		draw();
	}
	const threads = (some, typed) =>
		some
			.filter((n) => !n.parentId)
			.map((n) => {
				const th = make("div", "thread");
				th.append(one(n, null));
				const under = make("div", "answers");
				under.append(...notes.filter((x) => x.parentId === n.id).sort((a, b) => a.createdAt - b.createdAt).map((x) => one(x, n)));
				if (answering === n.id) {
					const w = writer({
						hint: `Reply to ${n.author ?? D.owner}`,
						button: "Reply",
						send: async (body, name) => {
							const r = await post("comments", { trackId: n.trackId, atMs: n.atMs, name, body, parentId: n.id });
							answering = null;
							return r;
						},
					});
					under.append(w.box);
					if (typed) {
						w.text.value = typed;
						w.text.dispatchEvent(new Event("input"));
					}
				}
				if (under.childElementCount) th.append(under);
				return th;
			});
	let shown = "";
	async function load() {
		if (!list) return;
		const got = await post("notes", { mine }).catch(() => null);
		if (!got) return;
		notes = got;
		const now = JSON.stringify([got, answering]);
		// Nothing new: what someone is writing stays as it is.
		if (now === shown) return;
		shown = now;
		// Songs one after the other, in the order they're in.
		const order = new Map(T.map((t, i) => [t.versionId, D.ab ? 0 : i]));
		const nth = (n) => order.get(n.versionId) ?? 0;
		notes.sort((a, b) => nth(a) - nth(b) || a.atMs - b.atMs || a.createdAt - b.createdAt);
		const busy = !!replyBox() && document.activeElement === replyBox();
		paint();
		if (busy) replyBox()?.focus();
	}
	if (list) {
		load();
		addEventListener("focus", load);
		setInterval(() => document.visibilityState === "visible" && load(), 30000);
	}
	look(0, 1);
})();
