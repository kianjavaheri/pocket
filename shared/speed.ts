// Faster and slower. Like a tape (the pitch goes along), which is only playing the samples at another rate, or with the
// pitch kept, where the sound is cut in short pieces that are laid closer together or further apart.

/** Half as fast to twice as fast: an octave down to an octave up. */
export const SLOWEST = 0.5;
export const FASTEST = 2;

/** In steps of a hundredth, and never outside of what's possible. */
export const tidySpeed = (x: number) => Math.round(Math.min(FASTEST, Math.max(SLOWEST, x || 1)) * 100) / 100;
/** "0.85×". A speed that came from a tempo can be very close to 1× without being it: "1.003×". */
export const speedText = (x: number) => `${Number(x.toFixed(x !== 1 && Math.abs(x - 1) < 0.005 ? 3 : 2))}×`;
/** A tempo as it's shown: "157.5". */
export const bpmText = (bpm: number) => String(round1(bpm));
/** How fast a song of `bpm` has to go to be at `want`, exactly and not in steps. Null when that's too slow or too fast. */
export function speedFor(bpm: number, want: number): number | null {
	if (round1(want) === round1(bpm)) return 1;
	const x = want / bpm;
	// (What's shown is rounded: the lowest and highest it says have to work.)
	if (!(x > SLOWEST * 0.998 && x < FASTEST * 1.002)) return null;
	return Math.round(Math.min(FASTEST, Math.max(SLOWEST, x)) * 1e6) / 1e6;
}
/** "75 to 300 BPM": what a song of `bpm` can be. */
export const bpmRange = (bpm: number) => `${bpmText(bpm * SLOWEST)} to ${bpmText(bpm * FASTEST)} BPM`;
/** Where a speed is on a slider with 1× in the middle, 0 to 1, and back. */
export const speedSpot = (x: number) => Math.log2(x / SLOWEST) / Math.log2(FASTEST / SLOWEST);
export const speedAt = (spot: number) => tidySpeed(SLOWEST * (FASTEST / SLOWEST) ** spot);

/** What it does to the song, in words, next to its tempo now: "Was 140 BPM, 2.8 semitones lower". */
export function speedSays(speed: number, keepPitch: boolean, bpm?: number | null): string {
	if (speed === 1) return "As it is";
	const tempo = bpm ? `Was ${bpmText(bpm)} BPM` : null;
	const by = Math.round(Math.abs(12 * Math.log2(speed)) * 10) / 10;
	const pitch = keepPitch || !by ? "same pitch" : `${by} semitone${by === 1 ? "" : "s"} ${speed < 1 ? "lower" : "higher"}`;
	return tempo ? `${tempo}, ${pitch}` : pitch[0]!.toUpperCase() + pitch.slice(1);
}
const round1 = (x: number) => Math.round(x * 10) / 10;

/** Lets other things happen in between. Called often; decides by itself when it's time. */
export type Breathe = () => Promise<void> | undefined;

/** Seconds. A piece fades into the next one over this long. */
const HOP = 0.02;
/** How far a piece may move to fit onto the one before it: half the length of the lowest notes. */
const REACH = 0.0125;
/** The best spot is first looked for on every 8th sample. */
const COARSE = 8;

/**
 * The same sound at another speed, with the pitch it had. Each piece is taken from about where it should come from, moved a
 * little to where the wave goes on like the one before it. What was at second `t` is at `t / speed` afterwards.
 */
export async function stretch(channels: Float32Array[], rate: number, speed: number, breathe?: Breathe): Promise<Float32Array[]> {
	const length = channels[0]!.length;
	const out = channels.map(() => new Float32Array(Math.round(length / speed)));
	const total = out[0]!.length;
	const hop = Math.max(COARSE, Math.round((rate * HOP) / COARSE) * COARSE);
	const reach = Math.round((rate * REACH) / COARSE) * COARSE;

	// One channel is enough to see where the wave fits, with room around it so nothing is read past its ends.
	const room = hop * 2 + reach + COARSE;
	const mono = new Float32Array(length + room * 2);
	for (const c of channels) for (let i = 0; i < length; i++) mono[i + room]! += c[i]!;
	await breathe?.();
	const rough = new Float32Array(Math.ceil(mono.length / COARSE));
	for (let i = 0; i < rough.length; i++) {
		let sum = 0;
		for (let k = i * COARSE, end = Math.min(mono.length, k + COARSE); k < end; k++) sum += mono[k]!;
		rough[i] = sum;
	}
	await breathe?.();

	const fade = new Float32Array(hop);
	for (let i = 0; i < hop; i++) fade[i] = Math.sin(((i + 0.5) / hop) * (Math.PI / 2)) ** 2;

	/** Where the piece before this one would have gone on. */
	let goesOn = 0;
	for (let at = 0; at < total; at += hop) {
		// (Its middle is what has to be on time, so hits land where they should.)
		const should = at ? Math.round((at + hop) * speed) - hop : 0;
		let from = should;
		if (at && goesOn < length) {
			if (Math.abs(goesOn - should) <= 1) from = goesOn;
			else {
				const near = Math.max(-room + reach, Math.min(length, should));
				from = near + bestFit(rough, Math.round((goesOn + room) / COARSE), Math.round((near + room) / COARSE), hop / COARSE, reach / COARSE, 1) * COARSE;
				from += bestFit(mono, goesOn + room, from + room, hop, COARSE, 4);
			}
		}
		const n = Math.min(hop, total - at);
		for (const [c, source] of channels.entries()) {
			const to = out[c]!;
			if (from === goesOn) for (let i = 0; i < n; i++) to[at + i] = source[from + i] ?? 0;
			else
				for (let i = 0; i < n; i++) {
					const up = fade[i]!;
					to[at + i] = (source[goesOn + i] ?? 0) * (1 - up) + (source[from + i] ?? 0) * up;
				}
		}
		goesOn = from + hop;
		const wait = breathe?.();
		if (wait) await wait;
	}
	return out;
}

/** How far from `near` (at most `reach`) the wave looks most like it does at `like`. `step`: compares only every so many samples. */
function bestFit(x: Float32Array, like: number, near: number, size: number, reach: number, step: number): number {
	let best = 0;
	let score = -Infinity;
	for (let d = -reach; d <= reach; d++) {
		const at = near + d;
		if (at < 0 || at + size > x.length) continue;
		let both = 0;
		let own = 1e-9;
		for (let i = 0; i < size; i += step) {
			const v = x[at + i]!;
			both += v * x[like + i]!;
			own += v * v;
		}
		// (No reason to move in silence: then the nearest wins.)
		const s = both / Math.sqrt(own) - Math.abs(d) * 1e-9;
		if (s > score) [score, best] = [s, d];
	}
	return best;
}

const ZEROS = 20;
const FINE = 512;
let kernel: Float32Array | null = null;
/** A sinc that fades out (Kaiser), for half of it: it's the same on both sides. */
function sinc(): Float32Array {
	if (kernel) return kernel;
	const bessel = (x: number) => {
		let [sum, term] = [1, 1];
		for (let k = 1; k < 40; k++) sum += term *= (x / (2 * k)) ** 2;
		return sum;
	};
	const beta = 9;
	const whole = bessel(beta);
	kernel = new Float32Array(ZEROS * FINE + 2);
	for (let i = 0; i <= ZEROS * FINE; i++) {
		const t = i / FINE;
		kernel[i] = (t ? Math.sin(Math.PI * t) / (Math.PI * t) : 1) * (bessel(beta * Math.sqrt(1 - (t / ZEROS) ** 2)) / whole);
	}
	return kernel;
}

/** Reads the samples `step` at a time (1.5: one and a half times as fast, pitch and all), without adding anything that wasn't there. */
export async function resample(channels: Float32Array[], step: number, breathe?: Breathe): Promise<Float32Array[]> {
	if (step === 1) return channels;
	const length = channels[0]!.length;
	const out = channels.map(() => new Float32Array(Math.round(length / step)));
	const table = sinc();
	// Faster: what would end up above what the file can hold is taken out first.
	const cut = Math.min(1, 1 / step) * 0.97;
	const reach = ZEROS / cut;
	const weights = new Float32Array(Math.ceil(reach) * 2 + 2);
	for (let i = 0; i < out[0]!.length; i++) {
		const at = i * step;
		const first = Math.max(0, Math.ceil(at - reach));
		const last = Math.min(length - 1, Math.floor(at + reach));
		for (let k = first; k <= last; k++) {
			const t = Math.abs(at - k) * cut * FINE;
			const j = t | 0;
			weights[k - first] = (table[j]! + (table[j + 1]! - table[j]!) * (t - j)) * cut;
		}
		for (let c = 0; c < channels.length; c++) {
			const source = channels[c]!;
			let sum = 0;
			for (let k = first; k <= last; k++) sum += source[k]! * weights[k - first]!;
			out[c]![i] = sum;
		}
		if (!(i & 2047)) {
			const wait = breathe?.();
			if (wait) await wait;
		}
	}
	return out;
}
