// Playing on one device from another. Every open Pocket is in the account's list (lib/live.ts). Moving a song
// to one hands it the queue and the second it's at; from then on this device shows what that one says and its
// buttons work over there, until something moves back here.
import type { Device, DeviceInfo, DeviceNow, FromHub } from '@shared/devices';
import type { TrackVersion } from '@shared/types';
import { create } from 'zustand';

import { api, CLIENT_ID } from '@/lib/api';
import { engine } from '@/lib/engine';
import { sendLive, setLiveBusy, setLiveHandlers } from '@/lib/live';
import { isLocalId } from '@/lib/localLibrary';
import { thisDevice } from '@/lib/uploadTo';
import { whoAmI } from '@/lib/whoAmI';
import { commentCame } from './comments';
import { trackById, useLibrary } from './library';
import { playElsewhere, type QueueItem, SENDABLE, type Sendable, type Taken, usePlayer } from './player';
import { move, without } from './queue';
import { ui } from './ui';

/** `version`: a mix picked by hand. The others play whatever is newest. (`at`, `added`: see queue.ts.) */
type Item = { id: string; version?: TrackVersion; at?: number; added?: boolean };
interface Shared extends Omit<Taken, 'queue'> {
  /** Left out when it's still the same. */
  items?: Item[];
  duration: number;
  playing: boolean;
  buffering: boolean;
  upNext: number | null;
  /** (Not from an older Pocket.) */
  before?: number | null;
}

type Msg =
  /** Tell me what you're playing, now and whenever it changes. */
  | { kind: 'watch' }
  | { kind: 'unwatch' }
  | { kind: 'state'; state: Shared }
  | { kind: 'do'; what: Sendable | 'play' | 'pause'; args: unknown[] }
  /** Play this from here on. I'll be watching. */
  | { kind: 'take'; state: Shared }
  /** It moved to me: be quiet. */
  | { kind: 'release' }
  /** I'm not the one playing anymore, that one is. */
  | { kind: 'moved'; client: string }
  | { kind: 'oops'; text: string };

export const useConnect = create<{
  /** The other devices with Pocket open. */
  devices: Device[];
  /** The one that plays instead of this one. */
  on: Device | null;
  /** This device, as the others see it. */
  me: DeviceInfo | null;
}>(() => ({ devices: [], on: null, me: null }));

const tell = (client: string, msg: Msg) => sendLive({ type: 'to', client, msg });

// ---------------------------------------------------------------- this device plays: tell the others

const watchers = new Set<string>();
/** What the watchers were last told, to notice jumps: they count along by themselves. */
let told: { queue: QueueItem[]; at: number; position: number; playing: boolean } | null = null;
let telling: ReturnType<typeof setTimeout> | null = null;

const itemsOf = (queue: QueueItem[]): Item[] => queue.map(({ trackId: id, version, pinned, at, added }) => ({ id, at, added, ...(pinned ? { version } : null) }));

function shared(withQueue: boolean): Shared {
  const { queue, index, from, position, duration, playing, buffering, shuffle, repeat, stayOnTrack, loop, sped, upNext, before } = usePlayer.getState();
  return { ...(withQueue ? { items: itemsOf(queue) } : null), index, from, position, duration, playing, buffering, shuffle, repeat, stayOnTrack, loop, sped, upNext, before };
}

function tellWatchers(everything = false) {
  if (telling) clearTimeout(telling);
  telling = null;
  if (!watchers.size || useConnect.getState().on) return;
  const { queue, position, playing } = usePlayer.getState();
  const state = shared(everything || told?.queue !== queue);
  told = { queue, position, playing, at: Date.now() };
  for (const client of watchers) tell(client, { kind: 'state', state });
}

/** Several things change at once when a song starts. */
const tellSoon = () => (telling ??= setTimeout(tellWatchers, 40));

function nowPlaying(): DeviceNow | null {
  const { queue, index, playing, elsewhere } = usePlayer.getState();
  const item = queue[index];
  return elsewhere || !item ? null : { title: trackById(item.trackId)?.title ?? '', playing };
}
let lastNow = '';
function tellNow() {
  const now = nowPlaying();
  const key = JSON.stringify(now);
  if (key !== lastNow && sendLive({ type: 'now', now })) lastNow = key;
}

usePlayer.subscribe((s, prev) => {
  if (s.playing !== prev.playing || s.elsewhere !== prev.elsewhere) setLiveBusy(s.playing && !s.elsewhere);
  if (s.playing !== prev.playing || s.queue !== prev.queue || s.index !== prev.index || s.elsewhere !== prev.elsewhere) tellNow();
  if (s.elsewhere || !watchers.size) return;
  const expected = told ? told.position + (told.playing ? ((Date.now() - told.at) / 1000) * (s.sped?.speed ?? 1) : 0) : 0;
  const changed = (['queue', 'index', 'from', 'duration', 'playing', 'buffering', 'shuffle', 'repeat', 'stayOnTrack', 'loop', 'sped', 'upNext'] as const).some((k) => s[k] !== prev[k]);
  if (changed || Math.abs(s.position - expected) > 0.7) tellSoon();
});

/** The queue as this device knows it, and where in it the song is that's on. Null if that song isn't here. `place`: where one of theirs is in it. */
function queueFrom(items: Item[], index: number): { queue: QueueItem[]; index: number; place: (i: number | null) => number | null } | null {
  const queue: QueueItem[] = [];
  const places = new Map<number, number>();
  items.forEach(({ id, version, at, added }, i) => {
    const current = trackById(id)?.currentVersion;
    if (!current && !version) return;
    places.set(i, queue.length);
    queue.push({ trackId: id, at, added, ...(version && version.id !== current?.id ? { version, pinned: true } : { version: (current ?? version)! }) });
  });
  const at = places.get(index);
  return at == null ? null : { queue, index: at, place: (i) => (i == null ? null : (places.get(i) ?? null)) };
}

// ---------------------------------------------------------------- another device plays: show it here

let items: Item[] = [];
let shown: { state: Shared; at: number } | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
/** Gives up on a device that says nothing, or left. */
let silence: ReturnType<typeof setTimeout> | null = null;

function tick() {
  if (!shown?.state.playing) return;
  const { state, at } = shown;
  let position = state.position + ((Date.now() - at) / 1000) * (state.sped?.speed ?? 1);
  const l = state.loop;
  if (l && state.position < l.end && position >= l.end) position = l.start + ((position - l.end) % (l.end - l.start));
  usePlayer.setState({ position: Math.min(position, state.duration || position) });
}

/** From now on it's this, counting along while it plays. */
function show(state: Shared) {
  if (state.items) items = state.items;
  shown = { state, at: Date.now() };
  if (ticker) clearInterval(ticker);
  ticker = state.playing ? setInterval(tick, 250) : null;
  const { index, from, position, duration, playing, buffering, shuffle, repeat, stayOnTrack, loop, sped = null, upNext, before } = state;
  const known = queueFrom(items, index);
  // A song this device hasn't heard of yet: it shows up as soon as the library is in step.
  if (!known && items.length) void useLibrary.getState().refresh();
  const same = usePlayer.getState().queue;
  const queue = known?.queue ?? [];
  const unchanged = same.length === queue.length && same.every((q, i) => q.trackId === queue[i]!.trackId && q.version === queue[i]!.version && q.at === queue[i]!.at && !q.added === !queue[i]!.added);
  usePlayer.setState({ queue: unchanged ? same : queue, index: known?.index ?? 0, from, position, duration, playing, buffering, shuffle, repeat, stayOnTrack, loop, sped, upNext: known ? known.place(upNext) : upNext, before: known ? (before === undefined ? (!shuffle && known.index ? known.index - 1 : null) : known.place(before)) : null });
}

useLibrary.subscribe((s, prev) => {
  if (s.tracks !== prev.tracks && useConnect.getState().on && shown) {
    tick();
    show({ ...shown.state, position: shown.state.playing ? usePlayer.getState().position : shown.state.position });
  }
});

function giveUpIn(ms: number, why: (name: string) => string) {
  if (silence) clearTimeout(silence);
  silence = setTimeout(() => {
    const { on } = useConnect.getState();
    if (!on) return;
    comeBack(false);
    ui.toast(why(on.name));
  }, ms);
}
const heard = () => {
  if (silence) clearTimeout(silence);
  silence = null;
};

/** Stop showing the other device. What was on stays, here. */
function letGo(): Taken | null {
  heard();
  if (ticker) clearInterval(ticker);
  ticker = null;
  shown = null;
  items = [];
  if (!useConnect.getState().on) return null;
  const { queue, index, from, position, shuffle, repeat, stayOnTrack, loop, sped } = usePlayer.getState();
  useConnect.setState({ on: null });
  playElsewhere(null);
  return { queue, index, from, position, shuffle, repeat, stayOnTrack, loop, sped };
}

function comeBack(play: boolean) {
  const what = letGo();
  if (what?.queue.length) void usePlayer.getState().take(what, play);
}

function goTo(device: Device) {
  useConnect.setState({ on: device });
  playElsewhere(command);
  giveUpIn(8000, (name) => `Couldn’t reach ${name}.`);
}

let looping: ReturnType<typeof setTimeout> | null = null;
let speeding: ReturnType<typeof setTimeout> | null = null;
/** A button here, for the device that plays. Shown right away; what it says next is what counts. */
function command(what: Sendable, args: unknown[]) {
  const { on } = useConnect.getState();
  if (!on) return;
  const ask = (name: Sendable | 'play' | 'pause', a: unknown[] = []) => {
    if (!tell(on.client, { kind: 'do', what: name, args: a })) ui.toast(`Not connected. ${on.name} keeps going by itself.`);
  };
  const p = usePlayer.getState();
  const guess = (patch: Partial<Shared>) => {
    tick();
    show({ ...shared(false), position: usePlayer.getState().position, ...patch });
  };
  if (what === 'toggle') {
    if (!p.queue.length) return;
    const play = !(p.playing || p.buffering);
    if (shown) guess({ playing: play, buffering: false });
    return ask(play ? 'play' : 'pause');
  }
  if (what === 'seek') {
    if (shown) guess({ position: args[0] as number });
  } else if (what === 'setLoop') {
    // Dragging a handle: only where it ends up.
    if (shown) guess({ loop: args[0] as Shared['loop'] });
    if (looping) clearTimeout(looping);
    looping = setTimeout(() => ask('setLoop', [args[0]]), 150);
    return;
  } else if (what === 'setSpeed') {
    const [speed, keepPitch] = args as [number, boolean];
    const id = p.queue[p.index]?.trackId;
    if (shown && id) guess({ sped: speed === 1 ? null : { trackId: trackById(id)?.parentId ?? id, speed, keepPitch } });
    usePlayer.setState({ keepPitch });
    if (speeding) clearTimeout(speeding);
    speeding = setTimeout(() => ask('setSpeed', [speed, keepPitch]), 150);
    return;
  } else if (what === 'playTracks') {
    const [ids, start, from, versions] = args as [string[], number | undefined, string | null | undefined, Record<string, TrackVersion> | undefined];
    const first = start == null ? undefined : ids[start];
    if (isLocalId(first)) return onlyHere();
    const sent = ids.filter((id) => !isLocalId(id));
    if (!sent.length) return onlyHere();
    // Only what it wouldn't pick by itself.
    const older = Object.entries(versions ?? {}).filter(([id, v]) => sent.includes(id) && trackById(id)?.currentVersion?.id !== v.id);
    return ask('playTracks', [sent, first == null ? null : sent.indexOf(first), from ?? null, ...(older.length ? [Object.fromEntries(older)] : [])]);
  } else if (what === 'playVersion' && isLocalId(args[0] as string)) {
    return onlyHere();
  } else if (what === 'addToQueue') {
    const sent = (args[0] as string[]).filter((id) => !isLocalId(id));
    return sent.length ? ask(what, [sent]) : onlyHere();
  } else if (what === 'moveQueued') {
    const [from, to, id] = args as [number, number, string];
    ask(what, [from, to, id]);
    // Where it was dropped, right away.
    return usePlayer.setState(move(p, p.repeat, from, to));
  } else if (what === 'removeQueued') {
    ask(what, args.slice(0, 2));
    return usePlayer.setState(without(p, args[0] as number[]));
  } else if (what === 'playQueued') {
    return ask(what, args.slice(0, 2));
  }
  // (Buttons hand over their click with it, which means nothing over there.)
  ask(what, what === 'playVersion' ? args.slice(0, 3) : what === 'seek' || what === 'setRepeat' ? args.slice(0, 1) : what === 'previous' && args[0] === true ? [true] : []);
}
const onlyHere = () => ui.toast(`That song is only on ${thisDevice}. Upload it to play it somewhere else.`);

// ---------------------------------------------------------------- moving

/** Play on that device from here on: this device's song if it's playing one, or else whatever is on over there. */
export function playOn(device: Device) {
  const { on } = useConnect.getState();
  if (on?.client === device.client) return;
  const p = usePlayer.getState();
  const item = p.queue[p.index];
  const active = p.playing || p.buffering;
  // Nothing to bring, or it's already busy with something of its own.
  if (!item || (!active && device.now?.playing)) {
    if (on) tell(on.client, { kind: 'unwatch' });
    letGo();
    goTo(device);
    if (!tell(device.client, { kind: 'watch' })) offline();
    return;
  }
  if (isLocalId(item.trackId)) return onlyHere();
  const state = { ...shared(false), playing: active, items: [] as Item[] };
  itemsOf(p.queue).forEach((q, i) => {
    if (isLocalId(q.id)) return;
    if (i === p.index) state.index = state.items.length;
    state.items.push(q);
  });
  if (!tell(device.client, { kind: 'take', state })) return void ui.toast('You’re offline.');
  if (on) tell(on.client, { kind: 'release' });
  for (const client of watchers) if (client !== device.client) tell(client, { kind: 'moved', client: device.client });
  watchers.clear();
  letGo();
  goTo(device);
  // Until it answers: the same song, waiting.
  show({ ...state, playing: false, buffering: active });
}

/** Bring it back to this device. */
export function playHere() {
  const { on } = useConnect.getState();
  if (!on) return;
  tell(on.client, { kind: 'release' });
  comeBack(usePlayer.getState().playing);
}

const offline = () => {
  letGo();
  ui.toast('You’re offline.');
};

/** Sent here by another device. */
async function takeOver(from: string, state: Shared) {
  const { on } = useConnect.getState();
  if (on && on.client !== from) tell(on.client, { kind: 'release' });
  letGo();
  watchers.add(from);
  let known = queueFrom(state.items ?? [], state.index);
  if (!known) {
    // Added a moment ago on the other device.
    await useLibrary.getState().refresh();
    known = queueFrom(state.items ?? [], state.index);
  }
  if (!known) return void tell(from, { kind: 'oops', text: 'It doesn’t have that song yet. Try again in a moment.' });
  const { position, shuffle, repeat, stayOnTrack, loop, sped, playing } = state;
  await usePlayer.getState().take({ ...known, from: state.from, position, shuffle, repeat, stayOnTrack, loop, sped }, playing);
  for (const id of new Set(known.queue.filter((q) => q.pinned).map((q) => q.trackId))) void renewLinks(id);
  tellWatchers(true);
  if (playing) checkSound(from);
}

/** A version picked by hand comes with a link that may be about to expire. */
async function renewLinks(id: string) {
  const list = await api.versions(id).catch(() => null);
  if (list) usePlayer.setState((s) => ({ queue: s.queue.map((q) => (q.pinned && q.trackId === id ? { ...q, version: list.find((v) => v.id === q.version.id) ?? q.version } : q)) }));
}

/** Browsers stay silent until someone has clicked in them once. */
function checkSound(from: string) {
  setTimeout(() => {
    const p = usePlayer.getState();
    if (p.elsewhere || !p.playing || !engine.silenced?.()) return;
    p.toggle();
    tell(from, { kind: 'oops', text: 'Click anywhere in it once, then press play. Browsers don’t allow sound before that.' });
  }, 900);
}

function received(from: string, m: Msg) {
  const { on, devices } = useConnect.getState();
  if (m.kind === 'watch') {
    watchers.add(from);
    if (on) tell(from, { kind: 'moved', client: on.client });
    else tellWatchers(true);
  } else if (m.kind === 'unwatch') {
    watchers.delete(from);
  } else if (m.kind === 'take') {
    void takeOver(from, m.state);
  } else if (m.kind === 'release') {
    watchers.delete(from);
    const p = usePlayer.getState();
    if (!on && (p.playing || p.buffering)) p.toggle();
  } else if (m.kind === 'do') {
    if (on) return;
    const p = usePlayer.getState();
    watchers.add(from);
    if (m.what === 'play' || m.what === 'pause') {
      if ((p.playing || p.buffering) !== (m.what === 'play')) p.toggle();
    } else if (SENDABLE.includes(m.what)) {
      // (JSON has no undefined, and a default only stands in for that.)
      (p[m.what] as (...args: unknown[]) => unknown)(...m.args.map((a) => a ?? undefined));
    }
    if (m.what === 'play' || m.what === 'playTracks' || m.what === 'playVersion') checkSound(from);
    tellSoon();
  } else if (from !== on?.client) {
    return; // Late news from a device that was let go.
  } else if (m.kind === 'state') {
    heard();
    show(m.state);
  } else if (m.kind === 'moved') {
    const to = devices.find((d) => d.client === m.client);
    if (m.client === CLIENT_ID || !to) return void comeBack(false);
    letGo();
    goTo(to);
    tell(to.client, { kind: 'watch' });
  } else if (m.kind === 'oops') {
    heard();
    if (shown) show({ ...shown.state, playing: false, buffering: false });
    ui.toast(`${on.name}: ${m.text}`);
  }
}

// ---------------------------------------------------------------- the list

let watchAgain = false;
function gotDevices(all: Device[]) {
  const others = all.filter((d) => d.client !== CLIENT_ID);
  useConnect.setState({ devices: others });
  for (const client of watchers) if (!others.some((d) => d.client === client)) watchers.delete(client);
  const { on } = useConnect.getState();
  if (!on) return;
  const still = others.find((d) => d.client === on.client);
  if (!still) {
    // It may only be switching networks.
    watchAgain = true;
    if (!silence) giveUpIn(10_000, (name) => `${name} isn’t connected anymore.`);
    return;
  }
  if (watchAgain) {
    watchAgain = false;
    tell(on.client, { kind: 'watch' });
  }
}

export const lookForDevices = () => void sendLive({ type: 'who' });

setLiveHandlers({
  async open() {
    const device = await whoAmI();
    useConnect.setState({ me: device });
    const now = nowPlaying();
    lastNow = JSON.stringify(now);
    watchAgain = !!useConnect.getState().on;
    sendLive({ type: 'hello', device, now });
  },
  message(m: Exclude<FromHub, { type: 'changed' }>) {
    if (m.type === 'devices') gotDevices(m.devices);
    else if (m.type === 'comment') commentCame(m);
    else if (m.type === 'from') received(m.client, m.msg as Msg);
    else if (m.type === 'gone') watchers.delete(m.client);
  },
  stop() {
    letGo();
    watchers.clear();
    lastNow = '';
    useConnect.setState({ devices: [] });
  },
});
