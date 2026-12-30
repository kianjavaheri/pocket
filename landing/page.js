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

	const run = () => {
		const v = clips[now];
		if (!v) return;
		if (seen && !held && !document.hidden) void play(v);
		else v.pause();
	};
	function show(i, byHand) {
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
	const setHeld = (to) => {
		held = to;
		hold.setAttribute("aria-pressed", String(to));
		hold.setAttribute("aria-label", to ? "Play the demo" : "Pause the demo");
		run();
	};
	hold.onclick = () => setHeld(!held);
	setHeld(held);
	(function line() {
		const v = clips[now];
		if (v?.duration && seen) tabs[now].lastElementChild.style.transform = `scaleX(${Math.min(1, v.currentTime / v.duration)})`;
		requestAnimationFrame(line);
	})();
	new IntersectionObserver(([e]) => {
		seen = e.isIntersecting;
		run();
	}, { threshold: 0.25 }).observe(screen);
	show(0);

	// ---------------------------------------------------------------- the other clips: only while they're on screen

	const lazy = all("video[data-lazy]");
	const shown = new Set();
	const io = new IntersectionObserver((list) => {
		for (const e of list) {
			if (e.isIntersecting) shown.add(e.target);
			else shown.delete(e.target);
			if (e.isIntersecting && !still && !document.hidden) void play(e.target);
			else e.target.pause();
		}
	}, { threshold: 0.3 });
	for (const v of lazy) io.observe(v);

	// The cards: under the mouse, or (touch) the one nearest the middle of the screen.
	const cards = all("video[data-hover]");
	const hover = matchMedia("(hover: hover)").matches;
	for (const v of cards) {
		if (!hover || still) continue;
		const card = v.closest("article");
		card.onmouseenter = () => void play(v);
		card.onmouseleave = () => v.pause();
	}
	if (!hover && !still) {
		const mid = new IntersectionObserver((list) => {
			for (const e of list) e.isIntersecting ? void play(e.target) : e.target.pause();
		}, { rootMargin: "-38% 0px -38% 0px" });
		for (const v of cards) mid.observe(v);
	}

	document.addEventListener("visibilitychange", () => {
		run();
		for (const v of shown) document.hidden || still ? v.pause() : void play(v);
	});

	// ---------------------------------------------------------------- sharing: the three points follow the clip, and jump to their part

	const share = $("#share-clip");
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
				if (!still) void share.play().catch(() => {});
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
