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
			$("ti").textContent = T[i].title;
			$("art").replaceWith(Object.assign(document.querySelectorAll(".row .art")[i].cloneNode(true), { id: "art" }));
			tint();
		}
		const dl = $("dl");
		if (dl) dl.href = T[i].downloadUrl;
		ruler();
		show();
	}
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
		if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.("input")) return;
		if (e.code === "Space") toggle();
		else if (e.key === "ArrowLeft") seek(on().currentTime - 5);
		else if (e.key === "ArrowRight") seek(on().currentTime + 5);
		else if (D.ab && /^[ab]$/i.test(e.key)) hear(e.key.toLowerCase() === "a" ? 0 : 1);
		else return;
		e.preventDefault();
	});

	// Matching the volume is only ever done when it's asked for, and says what it did.
	const match = $("match");
	if (match) {
		const [a, b] = T.map((t) => t.lufs);
		const off = Math.abs(a - b);
		const loud = a > b ? 0 : 1;
		let matched = false;
		match.onclick = () => {
			matched = !matched;
			players[loud].volume = matched ? 10 ** (-off / 20) : 1;
			match.setAttribute("aria-pressed", String(matched));
			match.textContent = !matched ? "Match volume" : off < 0.1 ? "Volume matched: they’re equally loud" : `Volume matched · ${"AB"[loud]} −${off.toFixed(1)} dB`;
		};
		// An iPhone doesn't let a page change the volume.
		const test = new Audio();
		test.volume = 0.5;
		match.hidden = test.volume !== 0.5;
	}

	// ------------------------------------------------------------ the waveform

	const wf = $("wf");
	let drag = null;
	let hover = null;
	let notes = [];
	function show() {
		$("tm").textContent = `${fmt(drag != null ? drag * dur() : on().currentTime)} / ${fmt(dur())}`;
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
		if (t.grid && long) {
			c.fillStyle = "rgba(255,255,255,.09)";
			for (const n of bars(t, long, w, 16)) c.fillRect(Math.round(((t.grid.start + (n - 1) * t.grid.bar) / long) * w), 0, 1, h - 10);
		}
		const p = t.peaks?.length ? t.peaks : Array.from({ length: 120 }, () => 0.12);
		const n = Math.max(1, Math.floor(w / 4.5));
		const at = drag ?? (long ? on().currentTime / long : 0);
		for (let i = 0; i < n; i++) {
			// The loudest of what this line stands for.
			let v = 0;
			for (let k = Math.floor((i / n) * p.length); k < Math.max(Math.floor((i / n) * p.length) + 1, Math.floor(((i + 1) / n) * p.length)); k++) v = Math.max(v, p[k] || 0);
			const tall = Math.max(3, v * (h - 12));
			c.fillStyle = i / n < at ? "#F2EFE6" : hover != null && i / n < hover ? "rgba(255,255,255,.42)" : "rgba(255,255,255,.26)";
			c.beginPath();
			c.roundRect(i * 4.5, mid - tall / 2, 2.6, tall, 1.3);
			c.fill();
		}
		if (!long) return;
		c.fillStyle = "#F5B946";
		for (const m of notes) {
			if (m.parentId || m.versionId !== t.versionId) continue;
			const x = Math.min(w - 3, Math.max(3, (m.atMs / 1000 / long) * w));
			if (m.endMs) {
				c.globalAlpha = 0.45;
				c.fillRect(x, h - 4.25, Math.max(0, (m.endMs / 1000 / long) * w - x), 2.5);
				c.globalAlpha = 1;
			}
			c.beginPath();
			c.arc(x, h - 3, 3, 0, 7);
			c.fill();
		}
	}
	/** The bars to draw, thinned out so they're `gap` apart: 1, 5, 9… */
	function bars({ grid }, long, w, gap) {
		const step = [1, 2, 4, 8, 16, 32, 64, 128].find((s) => (s * grid.bar * w) / long >= gap);
		const out = [];
		if (step) for (let n = Math.ceil((-grid.start - 0.001) / grid.bar / step) * step + 1; grid.start + (n - 1) * grid.bar <= long; n += step) out.push(n);
		return out;
	}
	function ruler() {
		const t = T[cur];
		const long = dur();
		const w = wf.clientWidth;
		const parts = $("parts");
		const nums = $("nums");
		parts.replaceChildren();
		nums.replaceChildren();
		if (!long) return;
		const named = (t.markers ?? []).filter((m) => m.name && m.atMs / 1000 < long);
		named.forEach((m, i) => {
			const left = (m.atMs / 1000 / long) * w;
			const room = (i + 1 < named.length ? (named[i + 1].atMs / 1000 / long) * w : w) - left - 6;
			if (room < 18) return;
			const b = make("button", "", m.name);
			b.style.cssText = `left:${left}px;max-width:${room}px`;
			b.onclick = () => seek(m.atMs / 1000);
			parts.append(b);
		});
		if (!t.grid) return;
		for (const n of bars(t, long, w, 44)) {
			const left = ((t.grid.start + (n - 1) * t.grid.bar) / long) * w;
			if (left > w - 14) continue;
			const s = make("span", "", n);
			s.style.left = `${left}px`;
			nums.append(s);
		}
	}
	const frac = (e) => {
		const r = wf.getBoundingClientRect();
		return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
	};
	wf.onpointerdown = (e) => {
		if (e.button) return;
		wf.setPointerCapture(e.pointerId);
		drag = frac(e);
		show();
	};
	wf.onpointermove = (e) => {
		hover = e.pointerType === "mouse" ? frac(e) : null;
		if (drag != null) drag = frac(e);
		show();
	};
	wf.onpointerleave = () => {
		hover = null;
		draw();
	};
	wf.onpointercancel = () => {
		drag = null;
		show();
	};
	wf.onpointerup = (e) => {
		if (drag == null) return;
		drag = null;
		seek(frac(e) * dur());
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
		at.textContent = fmt(held ? held.t : on().currentTime);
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
			const b = make("button", "spot", (D.ab ? `${"AB"[i]} · ` : T.length > 1 ? `${T[i].title} · ` : "") + fmt(n.atMs / 1000) + (n.endMs ? `–${fmt(n.endMs / 1000)}` : ""));
			b.title = "Play from here";
			b.onclick = () => {
				hear(i, n.atMs / 1000);
				play();
			};
			head.append(b);
		}
		head.append(make("time", "", ago(n.createdAt)));
		right.append(head, make("div", "said", n.body));
		if (D.comments && !root) {
			const b = make("button", "answer", "Reply");
			b.onclick = () => {
				answering = answering === n.id ? null : n.id;
				paint();
				list.querySelector(".answers .write input")?.focus();
			};
			right.append(b);
		}
		e.append(face(name), right);
		return e;
	}
	function paint() {
		const typed = list.querySelector(".answers .write input")?.value;
		const roots = notes.filter((n) => !n.parentId);
		$("count").textContent = notes.length || "";
		$("none").hidden = !!notes.length;
		list.replaceChildren(
			...roots.map((n) => {
				const th = make("div", "thread");
				th.append(one(n, null));
				const under = make("div", "answers");
				under.append(...notes.filter((x) => x.parentId === n.id).sort((a, b) => a.createdAt - b.createdAt).map((x) => one(x, n)));
				if (answering === n.id) {
					const w = writer({
						hint: `Reply to ${n.author ?? D.owner}`,
						button: "Reply",
						send: async (body, name) => {
							const r = await post("comments", { trackId: T[cur].id, atMs: n.atMs, name, body, parentId: n.id });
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
			}),
		);
		draw();
	}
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
		notes.sort((a, b) => order.get(a.versionId) - order.get(b.versionId) || a.atMs - b.atMs);
		const busy = list.contains(document.activeElement);
		paint();
		if (busy) list.querySelector(".answers .write input")?.focus();
	}
	if (list) {
		load();
		addEventListener("focus", load);
		setInterval(() => document.visibilityState === "visible" && load(), 30000);
	}
	show();
})();
