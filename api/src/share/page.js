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

	// ------------------------------------------------------------ tips: what a button does, when it's pointed at (as in the app)

	const KEY = /Mac|iPhone|iPad/i.test(navigator.platform) ? "⌘" : "Ctrl";
	const bubble = $("tip");
	let pointed = null;
	let soon = 0;
	let hidAt = 0;
	/** "What it does  Key" */
	const tell = () => {
		const text = pointed?.isConnected && pointed.dataset.tip;
		if (!text) return hush();
		const [what, key] = text.split("  ");
		bubble.replaceChildren(what);
		if (key) bubble.append(make("span", "", key));
		const [r, w, h] = [pointed.getBoundingClientRect(), bubble.offsetWidth, bubble.offsetHeight];
		const y = r.bottom + 7 + h < innerHeight - 4 ? r.bottom + 7 : r.top - h - 7;
		bubble.style.transform = `translate(${Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2))}px,${y}px)`;
		bubble.classList.add("on");
	};
	const hush = () => {
		clearTimeout(soon);
		if (bubble.classList.contains("on")) hidAt = Date.now();
		bubble.classList.remove("on");
	};
	const tip = (el, text) => {
		if (el.dataset.tip === text) return;
		el.dataset.tip = text;
		if (el === pointed && bubble.classList.contains("on")) tell();
	};
	const point = (el, at) => {
		if (el === pointed) return;
		hush();
		pointed = el;
		// From one button to the next it's there at once.
		if (el) soon = setTimeout(tell, at ?? (Date.now() - hidAt < 400 ? 0 : 380));
	};
	addEventListener("pointerover", (e) => e.pointerType !== "touch" && !e.buttons && point(e.target.closest?.("[data-tip]") ?? null));
	addEventListener("pointerdown", hush);
	addEventListener("scroll", hush, { passive: true });
	document.documentElement.addEventListener("pointerleave", () => point(null));
	addEventListener("focusin", (e) => point(e.target.matches?.(":focus-visible") ? e.target.closest("[data-tip]") : null));

	// ------------------------------------------------------------ the link: since when, and how long still

	const sent = () => {
		const day = new Date(D.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
		const left = D.expiresAt == null ? null : D.expiresAt - Date.now();
		const some = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
		const min = Math.ceil(left / 60000);
		const until = left <= 0 ? "The link has expired" : `Expires in ${min < 60 ? `${min} min` : min < 48 * 60 ? some(Math.round(min / 60), "hour") : some(Math.round(min / 1440), "day")}`;
		$("sent").textContent = ` on ${day}${left == null ? "" : ` · ${until}`}`;
		tip($("sent"), D.expiresAt == null ? "" : `Until ${new Date(D.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`);
	};
	sent();
	setInterval(sent, 30000);

	// ------------------------------------------------------------ playing

	let ctx = null;
	/** Has to start in a click, or browsers keep it silent. */
	const speakers = () => {
		// Else an iPhone on silent would play the song, and not its loop.
		if (navigator.audioSession) navigator.audioSession.type = "playback";
		ctx ??= new (window.AudioContext || window.webkitAudioContext)();
		if (ctx.state !== "running") ctx.resume().catch(() => {});
		return ctx;
	};
	/** A decoded song faster or slower, with the pitch it has (shared/speed.ts). In between it lets the page draw. */
	const atSpeed = async (song, speed) => {
		let then = performance.now();
		const channels = await Speed.stretch(
			Array.from({ length: song.numberOfChannels }, (_, c) => song.getChannelData(c)),
			song.sampleRate,
			speed,
			() => {
				if (performance.now() - then < 12) return;
				return new Promise((done) => {
					const { port1, port2 } = new MessageChannel();
					port1.onmessage = () => {
						port1.close();
						then = performance.now();
						done();
					};
					port2.postMessage(0);
				});
			},
		);
		const audio = ctx.createBuffer(channels.length, channels[0].length, song.sampleRate);
		channels.forEach((c, i) => audio.copyToChannel(c, i));
		return audio;
	};
	/**
	 * One player. It's an audio element, which starts right away; but that can't loop a part without a gap. So for a loop the
	 * whole sound is decoded, and once that's done (`use`) it plays from memory, which can. To the rest of the page it's the same.
	 */
	function deck(url, preload) {
		const el = Object.assign(new Audio(), { preload });
		if (url) el.src = url;
		/** The whole song, decoded. */
		let whole = null;
		/** What it plays from in memory, and how much of the song a second of that is: with its pitch kept it's a longer or shorter one. */
		let sound = null;
		let scale = 1;
		let stretched = null;
		let later = 0;
		let pace = { speed: 1, keep: false };
		let node = null;
		let vol = 1;
		let going = false;
		/** Where it was (seconds) when the speakers' clock said `since`. */
		let at = 0;
		let since = 0;
		let loop = null;
		let again = false;
		const round = () => loop ?? (again && whole ? { start: 0, end: whole.duration } : null);
		const now = () => {
			if (!sound) return el.currentTime;
			if (!going) return at;
			const p = at + (ctx.currentTime - since) * pace.speed;
			const r = round();
			return r && at < r.end && p >= r.end ? r.start + ((p - r.end) % (r.end - r.start)) : Math.min(p, whole.duration);
		};
		const turn = () => {
			const r = round();
			node.source.loop = !!r;
			if (r) [node.source.loopStart, node.source.loopEnd] = [r.start / scale, Math.min(r.end / scale, sound.duration)];
		};
		const quiet = () => {
			if (!node) return;
			const { source, gain } = node;
			node = null;
			source.onended = null;
			gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
			gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.006);
			source.stop(ctx.currentTime + 0.01);
		};
		const start = (from) => {
			quiet();
			const source = Object.assign(ctx.createBufferSource(), { buffer: sound });
			source.playbackRate.value = pace.speed / scale;
			const gain = ctx.createGain();
			source.connect(gain).connect(ctx.destination);
			gain.gain.setValueAtTime(0, ctx.currentTime);
			gain.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.006);
			node = { source, gain };
			turn();
			source.start(0, from / scale);
			[at, since, going] = [from, ctx.currentTime, true];
			source.onended = () => {
				if (node?.source !== source) return;
				[node, going, at] = [null, false, whole.duration];
				d.onpause?.();
				d.onended?.();
			};
		};
		/** Goes on from memory, from where it is. */
		const fromMemory = (audio, s, p) => {
			if (sound === audio) return;
			const playing = !d.paused;
			[sound, scale, at] = [audio, s, p];
			if (!playing) return;
			start(p);
			el.pause();
		};
		/** Back to the element. */
		const fromFile = (p) => {
			if (!sound) return;
			const playing = going;
			quiet();
			[sound, scale, going] = [null, 1, false];
			el.currentTime = p;
			if (playing) el.play().catch(() => {});
		};
		/** With its pitch kept, the song at that speed has to be worked out first. Until then, and when nothing's looped, the element does it. */
		const choose = (p = now()) => {
			clearTimeout(later);
			if (!whole) return;
			const { speed } = pace;
			if (!pace.keep || speed === 1) return fromMemory(whole, 1, p);
			if (stretched?.speed === speed) return fromMemory(stretched.audio, speed, p);
			fromFile(p);
			if (!round()) return;
			const song = whole;
			later = setTimeout(async () => {
				const audio = await atSpeed(song, speed);
				if (whole !== song || !pace.keep || pace.speed !== speed) return;
				stretched = { audio, speed };
				choose();
			}, 250);
		};
		const d = {
			get currentTime() {
				return now();
			},
			set currentTime(t) {
				const to = loop && t >= loop.end ? loop.start : t;
				if (!sound) el.currentTime = to;
				else if (going) start(to);
				else at = to;
			},
			get duration() {
				return sound ? whole.duration : el.duration;
			},
			get paused() {
				return sound ? !going : el.paused;
			},
			get readyState() {
				return sound ? 4 : el.readyState;
			},
			set src(u) {
				quiet();
				clearTimeout(later);
				[whole, sound, stretched, scale, going, at, loop] = [null, null, null, 1, false, 0, null];
				el.src = u;
			},
			set volume(v) {
				vol = el.volume = v;
				node?.gain.gain.setTargetAtTime(v, ctx.currentTime, 0.01);
			},
			async play() {
				if (!sound) return el.play();
				speakers();
				if (!going) start(at >= whole.duration - 0.01 ? 0 : at);
				d.onplay?.();
			},
			pause() {
				if (!sound) return el.pause();
				at = now();
				going = false;
				quiet();
				d.onpause?.();
			},
			addEventListener: (...a) => el.addEventListener(...a),
			/** Plays the song over and over. */
			set again(yes) {
				const p = now();
				again = el.loop = yes;
				if (node) {
					[at, since] = [p, ctx.currentTime];
					turn();
				} else if (yes) choose();
			},
			/** Plays only this part (seconds), over and over. */
			set loop(l) {
				const p = now();
				loop = l;
				if (l && p >= l.end) return void (d.currentTime = l.start);
				if (!node) return l && choose();
				[at, since] = [p, ctx.currentTime];
				turn();
			},
			/** How fast, and whether the pitch stays. */
			set pace(to) {
				const p = now();
				pace = to;
				// (The first one is what it goes back to with every new song.)
				el.defaultPlaybackRate = el.playbackRate = to.speed;
				el.preservesPitch = el.webkitPreservesPitch = to.keep;
				if (sound) [at, since] = [p, ctx.currentTime];
				if (node && scale === 1) node.source.playbackRate.value = to.speed;
				choose(p);
			},
			use(audio) {
				whole ??= audio;
				choose();
			},
			/** Until then: back to the start of the part, a little late. */
			check: () => !sound && loop && !el.paused && el.currentTime >= loop.end - 0.01 && (el.currentTime = loop.start),
		};
		for (const name of ["onplay", "onpause", "onended", "ontimeupdate", "onloadedmetadata"]) el[name] = () => !sound && d[name]?.();
		return d;
	}

	let cur = 0;
	/** An A/B link plays both from the start, so going from one to the other is instant. */
	const players = D.ab ? T.map((t) => deck(t.streamUrl, "auto")) : [deck("", "metadata")];
	const on = () => players[D.ab ? cur : 0];
	const dur = () => (Number.isFinite(on().duration) && on().duration) || (T[cur].durationMs || 0) / 1000;
	/** Where to go once it's known how long it is. */
	const seek = (t) => {
		const a = on();
		if (a.readyState) a.currentTime = Math.min(Math.max(0, t), Math.max(0, dur() - 0.05));
		else a.addEventListener("loadedmetadata", () => (a.currentTime = t), { once: true });
		line = part && t >= part.end ? part.start : t;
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
			// The part that's looped is the same bars over there.
			const there = part && { start: across(part.start), end: across(part.start) + (part.end - part.start) * D.map[cur].speed };
			cur = i;
			if (there) loopPart(there.end <= dur() + 0.05 ? { start: there.start, end: Math.min(there.end, dur()) } : null);
			seek(to);
			if (playing) {
				play();
				from.pause();
			}
			document.querySelectorAll(".ab button").forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
		} else {
			const playing = !on().paused;
			loopPart(null);
			delete T[cur].sound;
			cur = i;
			on().src = T[i].streamUrl;
			line = 0;
			setSpeed(1);
			if (t != null) seek(t);
			if (playing || t == null) play();
			document.querySelectorAll(".row").forEach((r, j) => r.classList.toggle("on", j === i));
			title();
			if (!D.ownArt) {
				$("art").replaceWith(Object.assign(document.querySelectorAll(".row .art")[i].cloneNode(true), { id: "art" }));
				tint();
			}
		}
		const dl = $("dl");
		if (dl) dl.href = T[i].downloadUrl;
		// The same bar is somewhere else in the other one: it's there at once.
		[followed, lag] = [false, 0];
		if (D.ab && follow && span < 1 && dur()) {
			from = Math.min(1 - span, Math.max(0, line / dur() - span / 2));
			[followed, before] = [true, line];
		}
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
			tip($("pp"), `${quiet ? "Play" : "Pause"}  Space`);
			// It sets off when the sound does.
			[clock.going, clock.sound, clock.soundAt] = [false, on().currentTime, performance.now()];
			if (!quiet) run();
			card();
		};
		a.onloadedmetadata = () => a === on() && (ruler(), show());
		a.ontimeupdate = () => (a.check(), a === on() && show());
		a.onended = () => !D.ab && cur < T.length - 1 && (hear(cur + 1), play());
	}
	/** What the computer or phone shows about what's playing, and what its buttons do. */
	const session = navigator.mediaSession;
	const card = () => {
		const t = T[cur];
		if (session) session.metadata = new MediaMetadata({ title: t.title, artist: t.by, artwork: [{ src: new URL(t.coverUrl ?? D.cover ?? "/apple-touch-icon.png", location.href).href }] });
	};
	const buttons = { play, pause: () => on().pause(), seekto: (e) => seek(e.seekTime) };
	if (D.pack) {
		buttons.previoustrack = () => (cur && line < 3 ? hear(cur - 1) : seek(0));
		buttons.nexttrack = () => cur < T.length - 1 && hear(cur + 1);
	}
	for (const [name, f] of Object.entries(buttons)) {
		try {
			session?.setActionHandler(name, f);
		} catch {
			// This browser doesn't have that one.
		}
	}
	/**
	 * Where the playhead is, in seconds. The sound's own clock goes in small steps, which shows close up: this goes evenly, and
	 * keeps to it. (As in the app: lib/playClock.ts)
	 */
	let line = 0;
	const clock = { sound: 0, soundAt: 0, going: false };
	let frames = 0;
	let last = 0;
	function run() {
		if (frames) return;
		last = performance.now();
		frames = requestAnimationFrame(function next(ms) {
			const passed = Math.min(0.1, Math.max(0, (ms - last) / 1000));
			last = ms;
			on().check();
			const playing = !on().paused;
			if (playing) {
				const sound = on().currentTime;
				if (sound !== clock.sound) [clock.sound, clock.soundAt, clock.going] = [sound, ms, true];
				const stuck = ms - clock.soundAt > 200;
				if (stuck) clock.going = false;
				if (clock.going) line += passed * speed;
				const off = sound - line;
				if (Math.abs(off) > 0.15) line = sound;
				else if (clock.going || stuck) line += off * (1 - Math.exp(-passed / 0.25));
			}
			lag *= Math.exp(-passed / 0.08);
			if (Math.abs(lag) * dur() < 0.001) lag = 0;
			show();
			frames = playing || lag ? requestAnimationFrame(next) : 0;
		});
	}
	if (!D.ab) on().src = T[0].streamUrl;
	$("pp").onclick = toggle;
	document.querySelectorAll(".row").forEach((r, i) => (r.onclick = () => (i === cur ? toggle() : hear(i))));
	document.querySelectorAll(".ab button").forEach((b, i) => (b.onclick = () => hear(i)));
	addEventListener("keydown", (e) => {
		const field = e.target.closest?.("input");
		hush();
		if (e.metaKey || e.ctrlKey || e.altKey || (field && (field.type !== "range" || e.code !== "Space"))) return;
		if (e.code === "Space") toggle();
		else if (e.key === "ArrowLeft") seek(on().currentTime - 5);
		else if (e.key === "ArrowRight") seek(on().currentTime + 5);
		else if (D.ab && /^[ab]$/i.test(e.key)) hear(e.key.toLowerCase() === "a" ? 0 : 1);
		else if (D.ab && /^x$/i.test(e.key)) e.repeat || hear(cur ? 0 : 1);
		else return;
		e.preventDefault();
	});

	// ------------------------------------------------------------ faster and slower

	let speed = 1;
	let keep = store.get("pocket.keepPitch") === "1";
	const panel = $("pace");
	const [big, says, slider, ticks, keeping] = panel.children;
	const [back, tempo] = big.children;
	const typed = tempo.firstElementChild;
	function setSpeed(to, kept = keep) {
		[speed, keep] = [to, kept];
		for (const a of players) a.pace = { speed, keep };
		const text = Speed.speedText(speed);
		const { bpm } = T[cur];
		$("speed").setAttribute("aria-pressed", String(speed !== 1));
		$("speed").setAttribute("aria-label", speed === 1 ? "Speed" : `Speed: ${text}`);
		$("speed").lastElementChild.textContent = speed === 1 ? "Speed" : text;
		back.firstElementChild.textContent = text;
		back.setAttribute("aria-label", speed === 1 ? text : `${text}. Back to 1×`);
		tip(back, speed === 1 ? "" : "Back to 1×");
		tempo.hidden = !bpm;
		if (bpm && document.activeElement !== typed) typed.value = Speed.bpmText(bpm * speed);
		big.classList.toggle("on", speed !== 1);
		says.textContent = Speed.speedSays(speed, keep, bpm);
		slider.value = Speed.speedSpot(speed);
		slider.setAttribute("aria-valuetext", text);
		slider.style.setProperty("--at", `${Speed.speedSpot(speed) * 100}%`);
		keeping.lastElementChild.setAttribute("aria-checked", String(keep));
		keeping.querySelector("small").textContent = keep ? "Only the tempo changes" : "The pitch goes along, like on a tape";
	}
	// (Easy to get back to 1× with.)
	slider.oninput = () => setSpeed(Math.abs(slider.value - 0.5) < 0.02 ? 1 : Speed.speedAt(Number(slider.value)));
	[...big.querySelectorAll("span button")].forEach((b, i) => (b.onclick = () => setSpeed(Speed.tidySpeed(speed + (i ? 0.01 : -0.01)))));
	back.onclick = () => setSpeed(1);
	let was = 1;
	typed.onfocus = () => {
		was = speed;
		typed.select();
	};
	typed.oninput = () => {
		const to = Speed.speedFor(T[cur].bpm, Number(typed.value.replace(",", ".")));
		setSpeed(to ?? was);
		if (!to) says.textContent = `It can be ${Speed.bpmRange(T[cur].bpm)}`;
	};
	typed.onblur = () => setSpeed(speed);
	typed.onkeydown = (e) => e.key === "Enter" && typed.blur();
	[...ticks.children].forEach((b, i) => (b.onclick = () => setSpeed([0.5, 1, 2][i])));
	keeping.lastElementChild.onclick = () => {
		store.set("pocket.keepPitch", keep ? "0" : "1");
		setSpeed(speed, !keep);
	};
	const open = (yes) => {
		if (panel.hidden === !yes) return;
		panel.hidden = !yes;
		$("speed").setAttribute("aria-expanded", String(yes));
		if (!yes) return;
		const [b, row] = [$("speed"), panel.parentElement];
		panel.style.left = `${Math.max(0, Math.min(b.offsetLeft - 8, row.clientWidth - panel.offsetWidth))}px`;
		panel.style.top = `${b.offsetTop + b.offsetHeight + 6}px`;
	};
	$("speed").onclick = () => open(panel.hidden);
	addEventListener("pointerdown", (e) => !panel.contains(e.target) && !$("speed").contains(e.target) && open(false));
	addEventListener("keydown", (e) => e.key === "Escape" && open(false));
	addEventListener("resize", () => open(false));
	setSpeed(1);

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
		tip($("mute"), v ? "Mute" : "Unmute");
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
		if (part) loopPart(part, true);
		show();
	};

	/** The part of the song that's shown, 0 to 1. */
	let from = 0;
	let span = 1;
	const CLOSEST = 3; // seconds
	const out = (f) => from + f * span;
	/** Zoomed in, the playhead stays in the middle and the waveform moves along under it. */
	let follow = store.get("pocket.follow") === "1";
	/** How far the middle still has to go to get there (0 to 1 of the song), after a jump. */
	let lag = 0;
	let followed = false;
	const setFollow = (yes) => {
		if (follow === yes) return;
		follow = yes;
		store.set("pocket.follow", yes ? "1" : "0");
		$("follow").setAttribute("aria-pressed", String(yes));
		tip($("follow"), yes ? "Stop following the playhead" : "Keep the playhead in the middle, with the waveform moving along");
		show();
	};
	$("follow").onclick = () => setFollow(!follow);
	const look = (f, s) => {
		span = s > 0.995 ? 1 : s;
		from = Math.min(1 - span, Math.max(0, f));
		const on = span < 1;
		$("zoom").setAttribute("aria-pressed", String(on));
		const close = `${1 / span < 9.95 ? (1 / span).toFixed(1).replace(/\.0$/, "") : Math.round(1 / span)}×`;
		$("zoom").innerHTML = `${on ? D.icons.zoomOut : D.icons.zoomIn}<span>${on ? close : "Zoom"}</span>`;
		const [less, all, more] = $("step").children;
		all.textContent = close;
		less.disabled = all.disabled = !on;
		more.disabled = span * dur() < CLOSEST * 1.001;
		tip($("zoom"), on ? "Show the whole song" : `Zoom in. Or pinch, or hold ${KEY} and scroll`);
		// Their room is always there, so nothing moves.
		for (const e of [$("follow"), map]) e.classList.toggle("away", !on);
		if (on) closer(T[cur]);
		ruler();
		show();
	};
	/** `by` times closer, with what's at `f` (0 to 1 across what's shown) staying where it is. */
	const zoom = (by, f) => {
		if (dur() < CLOSEST * 1.5) return;
		const s = Math.min(1, Math.max(CLOSEST / dur(), span / by));
		if (follow && span < 1) f = 0.5;
		look(from + (span - s) * f, s);
	};
	const slide = (by) => {
		if (span === 1 || !by) return;
		// Going to look somewhere else.
		setFollow(false);
		look(from + by * span, span);
	};
	$("zoom").onclick = () => (span < 1 ? look(0, 1) : look(line / (dur() || 1) - 0.125, Math.min(1, Math.max(0.25, CLOSEST / (dur() || 1)))));

	/** Twice as close, or half. Where the song is stays where it is on the screen; when that's not shown, the middle does. */
	const step = (by) => {
		const f = (line / (dur() || 1) - from) / span;
		zoom(by, f >= 0 && f <= 1 ? f : 0.5);
	};
	const [less, all, more] = $("step").children;
	less.onclick = () => step(0.5);
	all.onclick = () => look(0, 1);
	more.onclick = () => step(2);

	const decode = async (t, rate) => new OfflineAudioContext(1, 1, rate).decodeAudioData(await (await fetch(t.streamUrl)).arrayBuffer());

	/**
	 * Close up, the 200 points that come with a song are too few: then the sound itself is measured, once, a hundred times a
	 * second. Not for very long ones, which wouldn't fit in a phone's memory.
	 */
	async function closer(t) {
		if (t.fine !== undefined || dur() > 900) return;
		t.fine = null;
		try {
			const audio = t.sound ?? (await decode(t, 22050));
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
		if (on().paused && Math.abs(on().currentTime - line) > 0.15 && on().readyState) line = on().currentTime;
		const at = drag != null ? drag * dur() : line;
		const following = follow && span < 1 && !!dur() && drag == null && !down.size && !gripped;
		if (following) {
			// Coming from somewhere else it goes there quickly, but not at once.
			if (!followed) lag = at / dur() - from - span / 2;
			else if (Math.abs(at - before) > 0.12) lag += (at - before) / dur();
			before = at;
			from = Math.min(1 - span, Math.max(0, at / dur() - lag - span / 2));
			slip();
			if (lag) run();
		} else if (followed) lag = 0;
		followed = following;
		// Zoomed in it goes along with the song, a page at a time; not after someone who's looking somewhere else.
		if (following || (follow && span < 1)) before = at;
		else if (span < 1 && drag == null && dur()) {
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
			for (const n of bars(t, long, w, 16, from, from + span)) c.fillRect(Math.round(x((t.grid.start + (n - 1) * t.grid.bar) / long) * d) / d, 0, 1, h - 10);
		}
		const p = span < 1 && t.fine ? t.fine : t.peaks?.length ? t.peaks : Array.from({ length: 120 }, () => 0.12);
		const at = drag ?? (long ? line / long : 0);
		// Every line stands for a fixed bit of the song, so they stay the same while it moves along.
		const all = Math.max(1, Math.floor(w / 4.5 / span));
		const lines = new Path2D();
		for (let i = Math.max(0, Math.floor(from * all) - 1); i < all; i++) {
			const left = x(i / all);
			if (left > w) break;
			// The loudest of what this line stands for.
			let v = 0;
			for (let k = Math.floor((i / all) * p.length); k < Math.max(Math.floor((i / all) * p.length) + 1, Math.floor(((i + 1) / all) * p.length)); k++) v = Math.max(v, p[k] || 0);
			const tall = Math.max(3, v * (h - 12));
			lines.roundRect(left, mid - tall / 2, 2.6, tall, 1.3);
		}
		/** The lines between two places. A line the song is in the middle of is filled that far. */
		const fill = (color, a, b) => {
			if (b <= a) return;
			c.save();
			c.beginPath();
			c.rect(a, 0, b - a, h);
			c.clip();
			c.fillStyle = color;
			c.fill(lines);
			c.restore();
		};
		const played = Math.min(w, Math.max(0, x(at)));
		const pointed = Math.max(played, hover == null ? 0 : hover * w);
		fill("#F2EFE6", 0, played);
		fill("rgba(255,255,255,.42)", played, pointed);
		fill("rgba(255,255,255,.26)", pointed, w);
		$("loop").hidden = !part || !long;
		if (!long) return;
		if (part) {
			const [a, b] = [x(part.start / long), x(part.end / long)];
			const [area, l, r] = $("loop").children;
			area.style.left = `${Math.min(w, Math.max(0, a))}px`;
			area.style.width = `${Math.max(0, Math.min(w, b) - Math.max(0, a))}px`;
			for (const [e, at] of [[l, a], [r, b]]) {
				e.hidden = at < -1 || at > w + 1;
				e.style.left = `${at}px`;
			}
		}
		// Close up the color of the waveform says only roughly where it is.
		if (span < 1 && at >= from && at <= from + span) {
			c.fillStyle = "#F2EFE6";
			c.fillRect(Math.min(w - 2, Math.max(0, x(at) - 1)), 0, 2, h - 10);
		}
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
	/** The bars to draw from `f` to `g` (0 to 1), thinned out so they're `gap` apart: 1, 5, 9… */
	function bars({ grid }, long, w, gap, f, g) {
		const step = [1, 2, 4, 8, 16, 32, 64, 128].find((s) => (s * grid.bar * w) / (long * span) >= gap);
		const [a, b] = [Math.max(0, f * long), Math.min(long, g * long)];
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
		const x = (s) => ((s / long) / span) * w;
		const named = (t.markers ?? []).filter((m) => m.name && m.atMs / 1000 < long);
		const names = strip(w);
		named.forEach((m, i) => {
			const left = Math.max(0, x(m.atMs / 1000));
			const room = (i + 1 < named.length ? x(named[i + 1].atMs / 1000) : w / span) - left - 6;
			if (room < 18) return;
			const b = make("button", "", m.name);
			b.onclick = () => seek(m.atMs / 1000);
			tip(b, "Play from here");
			// (The one that's playing at the left edge keeps its name there: CSS.)
			const cell = make("div");
			cell.style.cssText = `left:${left}px;width:${room}px`;
			cell.append(b);
			names.append(cell);
		});
		if (names.childElementCount) parts.append(names);
		if (grid()) {
			// Some more than is shown, so it can move for a while.
			made = { from: from - 1.5 * span, to: from + 2.5 * span };
			const all = strip(w);
			for (const n of bars(t, long, w, 44, made.from, made.to)) {
				const left = x(t.grid.start + (n - 1) * t.grid.bar);
				if (left > w / span - 14) continue;
				const e = make("span", "", n);
				e.style.left = `${left}px`;
				all.append(e);
			}
			nums.append(all);
		}
		slip();
	}
	/** As wide as the song is now; it's scrolled to the part that's shown. */
	const strip = (w) => {
		const e = make("div", "strip");
		e.style.width = `${w / span}px`;
		return e;
	};
	let made = null;
	function slip() {
		if (grid() && made && ((from < made.from && made.from > 0) || (from + span > made.to && made.to < 1))) return ruler();
		const left = (from / span) * wf.clientWidth;
		for (const e of [$("parts"), $("nums")]) {
			e.scrollLeft = left;
			// Safari only scrolls by whole points, and the waveform moves by less.
			if (e.firstChild) e.firstChild.style.transform = `translateX(${Math.max(-1, Math.min(1, e.scrollLeft - left))}px)`;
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
		setFollow(false);
		if (grabbed < from || grabbed > from + span) look(grabbed - span / 2, span);
	};
	map.onpointermove = (e) => {
		if (grabbed == null) return;
		const f = fracOf(e, map);
		look(from + f - grabbed, span);
		grabbed = f;
	};
	map.onpointerup = map.onpointercancel = () => (grabbed = null);

	// ------------------------------------------------------------ a part, over and over; and the whole song again

	/** The part that's looped, in seconds. */
	let part = null;
	/** An end of it is being dragged. */
	let gripped = null;
	function loopPart(p, moving) {
		part = p;
		const b = $("part");
		b.setAttribute("aria-pressed", String(!!p));
		b.lastElementChild.textContent = p ? place(T[cur], p.start, p.end) : "Loop";
		tip(b, p ? "Stop looping" : "Loop a part of the song");
		if (!moving) {
			on().loop = p;
			if (p) gapless(cur);
		}
		draw();
	}
	/** Decodes the sound, so it can loop to the sample. Not very long songs: that wouldn't fit in memory. */
	async function gapless(i) {
		const t = T[i];
		speakers();
		if (dur() > (matchMedia("(pointer: coarse)").matches ? 420 : 900)) return;
		const audio = t.sound ?? (await (t.decoding ??= decode(t, ctx.sampleRate)).catch(() => null));
		delete t.decoding;
		if (!audio || (!D.ab && i !== cur)) return;
		t.sound = audio;
		players[D.ab ? i : 0].use(audio);
	}
	/** The bars that fit in the song whole: the first one, and the end of the last. */
	const edges = (g) => [Math.ceil((-g.start - NEAR) / g.bar) + 1, Math.floor((dur() - g.start + NEAR) / g.bar) + 1];
	const startOf = (g, n) => Math.min(dur(), Math.max(0, g.start + (n - 1) * g.bar));
	$("part").onclick = () => {
		if (part) return loopPart(null);
		if (!dur()) return;
		const g = T[cur].grid;
		const [first, end] = g ? edges(g) : [0, 0];
		// Eight bars from the one that's playing; 15 seconds when it's not known where they are.
		if (end > first) {
			const n = Math.min(8, end - first);
			const a = Math.min(Math.max(barAt(g, line), first), end - n);
			loopPart({ start: startOf(g, a), end: startOf(g, a + n) });
		} else {
			const long = Math.min(dur(), 15);
			const start = Math.max(0, Math.min(line, dur() - long));
			loopPart({ start, end: start + long });
		}
		if (D.ab) gapless(1 - cur);
	};
	/** One end to `t`: from bar to bar when those are shown, unless Alt is held. */
	const moveEnd = (which, t, free) => {
		const g = grid();
		if (g && !free) {
			const [first, end] = edges(g);
			const near = Math.min(end, Math.max(first, Math.round((t - g.start) / g.bar) + 1));
			t = startOf(g, near);
			if (which === "start" ? t > part.end - g.bar * 0.5 : t < part.start + g.bar * 0.5) return;
		}
		const least = 0.1;
		loopPart(which === "start" ? { ...part, start: Math.max(0, Math.min(t, part.end - least)) } : { ...part, end: Math.min(dur(), Math.max(t, part.start + least)) }, true);
	};
	/** Let go: what's playing goes along. */
	const settle = () => {
		loopPart(part);
		if (line < part.start) seek(part.start);
		else line = on().currentTime;
		show();
	};
	[["start", $("loop").children[1]], ["end", $("loop").children[2]]].forEach(([which, e]) => {
		e.onpointerdown = (ev) => {
			if (ev.button) return;
			ev.preventDefault();
			ev.stopPropagation();
			e.setPointerCapture(ev.pointerId);
			// It moves as far as the pointer does, wherever it was taken hold of.
			gripped = { x: ev.clientX, t: part[which] };
		};
		e.onpointermove = (ev) => gripped && moveEnd(which, gripped.t + ((ev.clientX - gripped.x) / wf.clientWidth) * span * dur(), ev.altKey);
		e.onpointerup = e.onpointercancel = () => {
			if (!gripped) return;
			gripped = null;
			settle();
		};
		e.onkeydown = (ev) => {
			const by = ev.key === "ArrowLeft" ? -1 : ev.key === "ArrowRight" ? 1 : 0;
			if (!by) return;
			ev.preventDefault();
			ev.stopPropagation();
			moveEnd(which, part[which] + by * (grid()?.bar ?? 1), ev.altKey);
			settle();
		};
	});
	let again = false;
	$("repeat").onclick = () => {
		again = !again;
		for (const a of players) a.again = again;
		$("repeat").setAttribute("aria-pressed", String(again));
		tip($("repeat"), again ? "Play it once" : "Play the song again when it ends");
	};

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
		if (D.ownArt || t.coverUrl) {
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
		at.textContent = held ? place(T[held.i], held.t) : place(T[cur], line);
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
				tip(b, "Play from here");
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
	$("follow").setAttribute("aria-pressed", String(follow));
	tip($("follow"), follow ? "Stop following the playhead" : "Keep the playhead in the middle, with the waveform moving along");
	look(0, 1);
})();
