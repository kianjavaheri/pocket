// Plays the track straight from the decoded files: what's heard here is what gets saved.
import * as E from '@shared/edit';

import { isTouchBrowser } from '@/lib/device';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { sourceOf } from './sources';
import { spedFor, spedNow } from './sped';
import { clipAround, total, useEditor } from './store';

/** A web view's connection to the speakers goes silent when it idles for long: a new one is made instead. */
const REST_MS = 20_000;
const SOFT = 0.006;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let resting: ReturnType<typeof setTimeout> | undefined;
let tick: ReturnType<typeof setInterval> | undefined;

/** One pass over the track: from `pos` at the audio clock's `at`, up to `until`. */
type Pass = { at: number; pos: number; until: number };
type Run = { out: GainNode; nodes: Set<AudioBufferSourceNode>; passes: Pass[]; /** It has come out of the speakers. */ heard: boolean };
let run: Run | null = null;
let head = 0;

const level = () => {
  const { volume, muted } = usePlayer.getState();
  return muted ? 0 : volume;
};
usePlayer.subscribe((s, p) => {
  if (master && ctx && (s.volume !== p.volume || s.muted !== p.muted)) master.gain.setTargetAtTime(level(), ctx.currentTime, 0.01);
  // One thing plays at a time.
  if (s.playing && !p.playing) pause();
});

function audio(): AudioContext {
  clearTimeout(resting);
  if (!ctx) {
    // iPhone: music, so the silent switch doesn't mute it.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session && isTouchBrowser) session.type = 'playback';
    ctx = new AudioContext({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.gain.value = level();
    master.connect(ctx.destination);
  }
  return ctx;
}

/** On a phone: the clip that goes round and round, while it does. */
let turn: { start: number; end: number } | null = null;
export const looping = () => turn;

/** What goes round: the selected clips, or everything. */
function range(): { start: number; end: number } {
  if (turn) return turn;
  const { edit, sel } = useEditor.getState();
  const mine = edit.clips.filter((c) => sel.includes(c.id));
  if (!mine.length) return { start: 0, end: total() };
  return { start: Math.min(...mine.map((c) => c.at)), end: Math.max(...mine.map((c) => E.endOf(c, sourceOf))) };
}

function schedule(pos: number, until: number, at: number) {
  const c = ctx!;
  const r = run!;
  r.passes.push({ at, pos, until });
  for (const s of E.segmentsOf(useEditor.getState().edit, sourceOf)) {
    if (s.end <= pos || s.at >= until) continue;
    const from = Math.max(s.at, pos);
    const to = Math.min(s.end, until);
    const { buffer, rate } = sourceOf(s.src);
    const node = c.createBufferSource();
    // With its pitch kept it comes from a file that was made for that, and plays as it is.
    const kept = s.keepPitch ? spedNow(s.src, s.speed) : undefined;
    node.buffer = kept ?? buffer;
    const pace = kept ? 1 : s.speed;
    node.playbackRate.value = pace;
    const gain = c.createGain();
    const when = (t: number) => at + t - pos;
    gain.gain.setValueAtTime(E.levelAt(s, from - s.at), when(from));
    for (const t of [s.at + s.fadeIn, s.end - s.fadeOut, s.end]) if (t > from) gain.gain.linearRampToValueAtTime(E.levelAt(s, t - s.at), when(t));
    node.connect(gain).connect(r.out);
    node.start(when(from), s.in / (rate * (kept ? s.speed : 1)) + (from - s.at) * pace, (to - from) * pace);
    r.nodes.add(node);
    node.onended = () => {
      r.nodes.delete(node);
      gain.disconnect();
    };
  }
}

/** Goes up with every play and pause: what was waiting for its sound gives up. */
let turns = 0;
export function play(from = position()) {
  const end = total();
  if (!end) return;
  const c = audio();
  void c.resume();
  const mine = ++turns;
  const wait = spedFor(useEditor.getState().edit);
  if (wait) {
    // Another speed: what's playing goes on until that can be heard.
    if (!run) head = from;
    if (!useEditor.getState().playing) useEditor.setState({ playing: true });
    wait.then(
      () => mine === turns && play(run ? position() : from),
      (e: Error) => {
        if (mine !== turns) return;
        pause();
        ui.toast(`That speed couldn’t be worked out. ${e.message}`);
      },
    );
    return;
  }
  halt();
  const p = usePlayer.getState();
  if (p.playing && !p.elsewhere) p.toggle();
  const { loop } = useEditor.getState();
  turn = loop && isTouchBrowser ? clipAround(from) : null;
  const r = loop ? range() : { start: 0, end };
  // Past the end, or outside of what goes round: from its beginning.
  if (from >= r.end - 0.01 || from < r.start) from = r.start;
  const out = c.createGain();
  const at = c.currentTime + 0.02;
  out.gain.setValueAtTime(0, at);
  out.gain.linearRampToValueAtTime(1, at + SOFT);
  out.connect(master!);
  const now: Run = (run = { out, nodes: new Set(), passes: [], heard: false });
  schedule(from, r.end, at);
  head = from;
  tick = setInterval(onTick, 60);
  if (!useEditor.getState().playing) useEditor.setState({ playing: true });
  // Waking the speakers takes a moment, and what moves along with it has to wait for that.
  const listen = () => {
    if (run !== now || !ctx) return;
    if (ctx.currentTime - (ctx.outputLatency || 0) < at) return void requestAnimationFrame(listen);
    now.heard = true;
    if (isTouchBrowser) useEditor.setState((s) => ({ moved: s.moved + 1 }));
  };
  listen();
}

function onTick() {
  if (!run || !ctx) return;
  const last = run.passes[run.passes.length - 1]!;
  const ends = last.at + last.until - last.pos;
  if (useEditor.getState().loop) {
    const r = range();
    if (ends < ctx.currentTime + 0.4 && r.end - r.start > 0.01) schedule(r.start, r.end, Math.max(ends, ctx.currentTime));
    // Only this pass and the one coming up matter.
    if (run.passes.length > 6) run.passes.splice(0, run.passes.length - 6);
  } else if (ctx.currentTime > ends + 0.05) {
    halt();
    head = 0;
    useEditor.setState((s) => ({ playing: false, moved: s.moved + 1 }));
    rest();
  }
}

/** Fades out and lets go of what's scheduled. */
function halt() {
  clearInterval(tick);
  const r = run;
  run = null;
  if (!r || !ctx) return;
  const t = ctx.currentTime;
  r.out.gain.cancelScheduledValues(t);
  r.out.gain.setTargetAtTime(0, t, SOFT / 3);
  for (const n of r.nodes) n.stop(t + SOFT * 3);
  setTimeout(() => r.out.disconnect(), 100);
}
function rest() {
  clearTimeout(resting);
  resting = setTimeout(() => {
    void ctx?.close();
    ctx = null;
  }, REST_MS);
}

/** Whether it can be heard already. */
export const running = () => !!run?.heard;

export function position(): number {
  if (!run || !ctx) return head;
  // What's in the speakers now was sent off a moment ago.
  const t = ctx.currentTime - (ctx.outputLatency || 0);
  const p = run.passes.findLast((x) => x.at <= t) ?? run.passes[0]!;
  return Math.max(p.pos, Math.min(p.until, p.pos + t - p.at));
}

export function pause() {
  if (!useEditor.getState().playing) return;
  turns++;
  head = position();
  halt();
  rest();
  useEditor.setState((s) => ({ playing: false, moved: s.moved + 1 }));
}
export const toggle = () => (useEditor.getState().playing ? pause() : play());
/** Stops where it is. Pressed again, goes back to the beginning. */
export const stop = () => (useEditor.getState().playing ? pause() : seek(0));

export function seek(t: number) {
  const to = Math.max(0, Math.min(total(), t));
  if (useEditor.getState().playing) play(to);
  else head = to;
  useEditor.setState((s) => ({ moved: s.moved + 1 }));
}
/** Jumps while the pointer is still moving over the ruler: the sound follows at the end. */
export function setHead(t: number) {
  head = Math.max(0, Math.min(total(), t));
}

// Changes are heard right away. (A drag counts once it's over.)
export const refresh = () => {
  if (!useEditor.getState().playing) {
    head = Math.min(head, total());
    // Ready for when play is pressed.
    spedFor(useEditor.getState().edit)?.catch(() => {});
    return;
  }
  const at = position();
  if (at >= total()) return total() ? play(0) : pause();
  play(at);
};
let heard = useEditor.getState().edit;
useEditor.subscribe((s, p) => {
  // `past` or `future` change with a finished step, never during a drag.
  const done = s.edit !== heard && (s.past !== p.past || s.future !== p.future);
  if (!done && s.loop === p.loop) return;
  heard = s.edit;
  refresh();
});

// A phone silences pages you aren't looking at. Stopped, it goes on from there when you're back.
if (isTouchBrowser) document.addEventListener('visibilitychange', () => document.hidden && pause());
