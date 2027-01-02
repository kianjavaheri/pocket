(() => {
	const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const $ = (s, from = document) => from.querySelector(s);
	const all = (s, from = document) => [...from.querySelectorAll(s)];
	const play = (v) => {
		if (!v.src && v.dataset.src) v.src = v.dataset.src;
		if (v.dataset.from && !v.readyState) v.addEventListener("loadedmetadata", () => (v.currentTime = +v.dataset.from), { once: true }); // where its picture is from
		return v.play().catch(() => {}); // Refused (battery saver): its first picture stays.
	};

	/** On a phone a clip is cropped: which part shows, and from when another ("seconds percent"). */
	function follow(v, { x, then }) {
		const [from, next] = (then ?? "").split(" ").map(Number);
		const set = () => v.style.setProperty("--x", `${then && v.currentTime >= from ? next : x}%`);
		set();
		if (then) v.addEventListener("timeupdate", set);
	}

	const nav = $(".nav");
	const edge = () => nav.classList.toggle("off", scrollY > 12);
	addEventListener("scroll", edge, { passive: true });
	edge();

	// ---------------------------------------------------------------- scrolling: heavy, as on kianjavaheri.com

	// The wheel moves where the page is going, and every frame it gets a tenth closer. Everything else (touch, keys, the
	// scroll bar, links in the page) scrolls as the browser does it, and ends the glide.
	if (!still) {
		let [target, at, last, time, raf] = [0, 0, -1, 0, 0];
		const stop = () => {
			cancelAnimationFrame(raf);
			raf = 0;
			last = -1;
		};
		const glide = (t) => {
			if (last >= 0 && Math.abs(scrollY - last) > 2) return stop(); // moved by something else
			at += (target - at) * (1 - 0.9 ** (Math.min(t - time, 64) / (1000 / 60)));
			time = t;
			if (Math.abs(target - at) < 0.5) at = target;
			scrollTo({ top: at, behavior: "instant" });
			last = scrollY;
			if (at === target) return stop();
			raf = requestAnimationFrame(glide);
		};
		addEventListener("wheel", (e) => {
			// (With Ctrl it's a zoom, and sideways is for the row of tabs.)
			if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
			e.preventDefault();
			if (!raf) {
				target = at = scrollY;
				time = performance.now();
			}
			const by = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
			target = Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, target + by));
			raf ||= requestAnimationFrame(glide);
		}, { passive: false });
		for (const what of ["keydown", "pointerdown", "click"]) addEventListener(what, stop, true);
	}

	// ---------------------------------------------------------------- a click on a clip: pause and play. The cursor says which

	const ICON = { Play: "M5 3v10l8-5z", Pause: "M4.500 3h2.300v10H4.500zM9.200 3h2.300v10H9.200z" };
	const hover = matchMedia("(hover: hover)").matches;
	const mouse = matchMedia("(hover: hover) and (pointer: fine)");
	const cursor = document.createElement("span");
	cursor.className = "cursor";
	cursor.setAttribute("aria-hidden", "true");
	cursor.innerHTML = '<span><svg viewBox="0 0 16 16" width="15" height="15"><path fill="currentColor"/></svg><b></b></span>';
	document.body.append(cursor);
	/** The clip's button the mouse is on. */
	let over = null;
	const words = new Map();
	function tell() {
		for (const [b, [what, name]] of words) {
			b.setAttribute("aria-label", `${what()} ${name}`.trim());
			if (b !== over) continue;
			$("b", cursor).textContent = what();
			$("svg", cursor).style.display = ICON[what()] ? "" : "none";
			if (ICON[what()]) $("path", cursor).setAttribute("d", ICON[what()]);
		}
	}
	/** All of `box` is a button. `what`: the word for what a click does. */
	function press(box, what, name, act) {
		const b = Object.assign(document.createElement("button"), { type: "button", className: "press" });
		words.set(b, [what, name]);
		b.onclick = act;
		const track = (e) => {
			if (e.pointerType !== "mouse" || !mouse.matches) return;
			if (over !== b) {
				over = b;
				tell();
			}
			document.documentElement.classList.add("label");
			// Around the pointer, and whole at the edges of the window.
			const [w, h] = [cursor.offsetWidth / 2 + 4, cursor.offsetHeight / 2 + 4];
			cursor.style.translate = `${Math.min(Math.max(e.clientX, w), document.documentElement.clientWidth - w)}px ${Math.min(Math.max(e.clientY, h), innerHeight - h)}px`;
		};
		// (Over as well: the page can scroll a clip under a mouse that stays where it is.)
		b.onpointerover = b.onpointermove = track;
		b.onpointerleave = () => {
			if (over !== b) return;
			over = null;
			document.documentElement.classList.remove("label");
		};
		box.append(b);
		return b;
	}
	const turn = (v) => (v.paused ? "Play" : "Pause");
	// "play" and "pause" don't bubble, but are seen on their way down.
	for (const what of ["play", "pause"]) document.addEventListener(what, tell, true);

	const share = $("#share-clip");
	/** On screen, or under the mouse. */
	const shown = new Set();
	/** Paused by hand. */
	const stopped = new Set(still ? all("video") : []);
	const update = (v) => (shown.has(v) && !stopped.has(v) && !document.hidden ? void play(v) : v.pause());
	const toggle = (v) => {
		if (v.paused) stopped.delete(v);
		else stopped.add(v);
		update(v);
	};
	const onScreen = (list) => {
		for (const { target: v, isIntersecting } of list) {
			if (isIntersecting) shown.add(v);
			else shown.delete(v);
			// Nothing says it's paused where there's no cursor: it plays again the next time.
			if (!isIntersecting && !hover && !still) stopped.delete(v);
			update(v);
		}
	};
	const io = new IntersectionObserver(onScreen, { threshold: 0.3 });

	// ---------------------------------------------------------------- the window with its tabs

	const screen = $("#screen");
	const tabs = all("[role=tab]");
	const say = $("#say");
	const hold = $("#hold");
	const clips = tabs.map((tab) => {
		tab.append(document.createElement("i"));
		const v = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "none", poster: `/landing/media/${tab.dataset.clip}.jpg` });
		v.setAttribute("playsinline", "");
		v.setAttribute("aria-label", tab.dataset.say);
		v.dataset.src = `/landing/media/${tab.dataset.clip}.mp4`;
		follow(v, tab.dataset);
		return v;
	});
	let now = -1;
	let seen = false; // on screen
	let held = still; // paused by hand
	let phoneFirst = false; // the phone beside it is in front

	const stage = $(".stage");
	const peek = $(".peek video");

	const run = () => {
		const v = clips[now];
		if (!v) return;
		if (seen && !held && !phoneFirst && !document.hidden) void play(v);
		else v.pause();
	};
	function show(i, byHand) {
		if (phoneFirst) bring(false);
		if (i === now) {
			if (byHand) clips[i].currentTime = 0;
			return run();
		}
		const before = clips[now];
		now = i;
		tabs.forEach((t, j) => {
			t.setAttribute("aria-selected", String(j === i));
			t.tabIndex = j === i ? 0 : -1;
			t.lastElementChild.style.transform = "";
		});
		screen.setAttribute("aria-labelledby", tabs[i].id);
		say.textContent = tabs[i].dataset.say;
		const v = clips[i];
		if (!v.isConnected) screen.append(v);
		void v.offsetWidth; // so it fades in from the start
		v.classList.add("on");
		if (v.readyState) v.currentTime = 0;
		if (before) {
			before.classList.remove("on");
			before.pause();
		}
		// The row scrolls sideways on a phone; the page itself stays put.
		const row = $(".tabs-scroll");
		row.scrollTo({ left: tabs[i].offsetLeft + tabs[i].offsetWidth / 2 - row.clientWidth / 2, behavior: still ? "auto" : "smooth" });
		run();
	}
	clips.forEach((v, i) => {
		v.onended = () => i === now && show((i + 1) % clips.length);
		// The next one is ready by the time this one ends.
		v.onplaying = () => {
			const next = clips[(i + 1) % clips.length];
			if (next.src) return;
			next.preload = "auto";
			next.src = next.dataset.src;
		};
	});
	tabs.forEach((t, i) => (t.onclick = () => show(i, true)));
	$(".tabs").onkeydown = (e) => {
		const to = { ArrowRight: now + 1, ArrowLeft: now - 1, Home: 0, End: tabs.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		show((to + tabs.length) % tabs.length, true);
		tabs[now].focus({ preventScroll: true });
	};
	/** The button below is for the one in front. */
	const showHold = () => {
		const off = phoneFirst ? stopped.has(peek) : held;
		hold.setAttribute("aria-pressed", String(off));
		hold.setAttribute("aria-label", off ? "Play the demo" : "Pause the demo");
	};
	/** Puts the phone in front of the window, or back behind it. */
	function bring(phone) {
		if (phoneFirst === phone) return;
		phoneFirst = phone;
		stage.classList.toggle("swap", phone);
		say.textContent = phone ? "The same song on your phone, with its versions and every note." : tabs[now].dataset.say;
		if (phone && !still) {
			stopped.delete(peek);
			if (peek.readyState) peek.currentTime = 0;
		}
		run();
		update(peek);
		showHold();
		tell();
	}
	const toggleWindow = () => {
		held = !clips[now].paused;
		run();
		showHold();
	};
	const togglePhone = () => {
		toggle(peek);
		showHold();
	};
	hold.onclick = () => (phoneFirst ? togglePhone() : toggleWindow());
	// (Its own button is the one below.)
	press(screen, () => (phoneFirst ? "Show computer" : turn(clips[now])), "", () => (phoneFirst ? bring(false) : toggleWindow())).tabIndex = -1;
	press($(".peek"), () => (phoneFirst ? turn(peek) : "Show phone"), "", () => (phoneFirst ? togglePhone() : bring(true)));
	// Too narrow for the phone beside it.
	matchMedia("(max-width: 1000px)").addEventListener("change", (e) => e.matches && bring(false));
	(function line() {
		const v = clips[now];
		if (v?.duration && seen) tabs[now].lastElementChild.style.transform = `scaleX(${Math.min(1, v.currentTime / v.duration)})`;
		requestAnimationFrame(line);
	})();
	new IntersectionObserver(([e]) => {
		seen = e.isIntersecting;
		run();
	}, { threshold: 0.25 }).observe(screen);

	// ---------------------------------------------------------------- the other clips: only while they're on screen

	const lazy = all("video[data-lazy]");
	for (const v of lazy) io.observe(v);
	press(share.parentElement, () => turn(share), "the clip", () => toggle(share));
	press($("#phone .phone-in"), () => turn($("#phone video")), "the clip", () => toggle($("#phone video")));

	// The cards: under the mouse, or (touch) the one nearest the middle of the screen.
	const cards = all("video[data-hover]");
	for (const v of cards) {
		const card = v.closest("article");
		const b = press(v.parentElement, () => turn(v), `“${$("h3", card).textContent}”`, () => {
			shown.add(v);
			toggle(v);
		});
		if (!hover) continue;
		card.onmouseenter = () => {
			shown.add(v);
			update(v);
		};
		card.onmouseleave = b.onblur = () => {
			if (card.matches(":hover")) return;
			shown.delete(v);
			update(v);
		};
	}
	if (!hover) {
		const mid = new IntersectionObserver(onScreen, { rootMargin: "-38% 0px -38% 0px" });
		for (const v of cards) mid.observe(v);
	}

	document.addEventListener("visibilitychange", () => {
		run();
		for (const v of shown) update(v);
	});
	showHold();
	show(0);
	tell();

	// ---------------------------------------------------------------- sharing: the three points follow the clip, and jump to their part

	const points = all(".points button");
	const at = points.map((b) => +b.dataset.at);
	const mark = (t) => {
		let i = at.length - 1;
		while (i > 0 && t < at[i]) i--;
		points.forEach((b, j) => b.classList.toggle("on", j === i));
	};
	mark(0);
	follow(share, share.dataset);
	share.ontimeupdate = () => mark(share.currentTime);
	points.forEach((b, i) => {
		b.onclick = () => {
			const jump = () => {
				share.currentTime = at[i] + 0.05;
				if (still) return;
				stopped.delete(share);
				void share.play().catch(() => {});
			};
			mark(at[i] + 0.05);
			if (share.readyState) return jump();
			share.addEventListener("loadedmetadata", jump, { once: true });
			if (!share.src) share.src = share.dataset.src;
			share.preload = "auto";
			share.load();
		};
	});
})();
