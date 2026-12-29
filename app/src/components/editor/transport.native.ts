// iPhone: plays the track with EditPlayer (modules/pocket-player). transport.ts does it everywhere else.
import { ui } from '@/stores/ui';
import { usePlayer } from '@/stores/player';
import { nativePlayer } from '../../../modules/pocket-player';
import { piecesFor, TOO_OLD } from './make.native';
import { clipAround, total, useEditor } from './store';

/** Where it was at a moment, while it plays. In between it's counted on from there. */
let clock: { pos: number; at: number } | null = null;
let head = 0;
/** The clip that goes round and round, while it does. */
let turn: { start: number; end: number } | null = null;
/** Goes up with every start and stop: one that took long mustn't come through after the next. */
let runs = 0;
let check: ReturnType<typeof setInterval> | undefined;

const moved = (more: { playing?: boolean } = {}) => useEditor.setState((s) => ({ ...more, moved: s.moved + 1 }));

usePlayer.subscribe((s, p) => {
  // One thing plays at a time.
  if (s.playing && !p.playing) pause();
});
nativePlayer?.addListener('onEditStop', (e) => {
  if (!clock) return;
  runs++;
  clock = null;
  clearInterval(check);
  head = e.ended ? 0 : e.position;
  moved({ playing: false });
});

/** Whether it can be heard already: waking the speakers takes a moment. */
export const running = () => !!clock;
export const looping = () => turn;
export function position(): number {
  if (!clock) return head;
  const at = clock.pos + (performance.now() - clock.at) / 1000;
  if (turn && at >= turn.end) return turn.start + ((at - turn.start) % (turn.end - turn.start));
  return Math.max(0, Math.min(total(), at));
}

export function play(from = position()) {
  const end = total();
  if (!end) return;
  if (!nativePlayer?.editPlay) return ui.toast(TOO_OLD);
  const p = usePlayer.getState();
  if (p.playing && !p.elsewhere) p.toggle();
  turn = useEditor.getState().loop ? clipAround(from) : null;
  if (from >= (turn?.end ?? end) - 0.01) from = turn?.start ?? 0;
  head = from;
  clock = null;
  const mine = ++runs;
  moved({ playing: true });
  void start(from, mine);
}

async function start(from: number, mine: number) {
  try {
    const { pieces, format } = await piecesFor(useEditor.getState().edit);
    if (mine !== runs) return;
    const at = await nativePlayer!.editPlay!(pieces, format.rate, from, turn && [turn.start, turn.end]);
    if (mine !== runs) return;
    clock = { pos: at, at: performance.now() };
    clearInterval(check);
    check = setInterval(() => void compare(mine), 500);
    moved();
  } catch (e) {
    if (mine !== runs) return;
    pause();
    ui.toast((e as Error).message || 'That couldn’t be played.');
  }
}

/** The two clocks drift apart, and headphones that come or go hold the sound up. */
async function compare(mine: number) {
  const s = await nativePlayer!.editStatus!();
  if (mine !== runs || !s.playing) return;
  const off = Math.abs(s.position - position());
  // Just before the end of the loop is close to its beginning.
  if (Math.min(off, turn ? turn.end - turn.start - off : off) < 0.04) return;
  clock = { pos: s.position, at: performance.now() };
  moved();
}

export function pause() {
  if (!useEditor.getState().playing) return;
  head = position();
  clock = null;
  runs++;
  clearInterval(check);
  void nativePlayer?.editPause?.();
  moved({ playing: false });
}
export const toggle = () => (useEditor.getState().playing ? pause() : play());

export function seek(t: number) {
  const to = Math.max(0, Math.min(total(), t));
  if (useEditor.getState().playing) return play(to);
  head = to;
  moved();
}

// Changes are heard right away. (A drag counts once it's over.)
let heard = useEditor.getState().edit;
useEditor.subscribe((s, p) => {
  if (s.loop === p.loop && (s.edit === heard || (s.past === p.past && s.future === p.future))) return;
  heard = s.edit;
  if (!s.playing) {
    head = Math.min(head, total());
    return;
  }
  const at = position();
  if (at < total()) return play(at);
  if (total()) play(0);
  else pause();
});
