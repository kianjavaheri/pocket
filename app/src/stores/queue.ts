// The order songs play in, as plain functions (stores/player.ts plays them). `queue` is always in playing order,
// shuffled or not: what's behind the song that's on is what comes next. Songs added by hand wait right behind it,
// ahead of the rest of the list.
import type { TrackVersion } from '@shared/types';

export interface QueueItem {
  trackId: string;
  /** Specific version to play (e.g. comparing an older mix); defaults to the current version. */
  version: TrackVersion;
  /** Picked by hand (an older mix): stays on it. Otherwise the song's newest version plays when its turn comes. */
  pinned?: boolean;
  /** Its place in the list that was started, however it's shuffled now. Not set: it isn't from that list. */
  at?: number;
  /** Waits in the queue: added by hand, or dragged up there. */
  added?: boolean;
}

export type RepeatMode = 'off' | 'one' | 'all';

export interface Line {
  queue: QueueItem[];
  index: number;
}

const listed = (q: QueueItem) => q.at != null;

function mix<T>(xs: T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** How many songs wait in the queue, ahead of the rest of the list. */
export function waiting({ queue, index }: Line): number {
  let n = 0;
  while (queue[index + 1 + n]?.added) n++;
  return n;
}

/** Those songs, and ones added by hand that were dragged further down: they aren't in the list, so they'd be lost with a new order of it. */
function queued({ queue, index }: Line): QueueItem[] {
  const n = waiting({ queue, index });
  return queue.slice(index + 1).filter((q, i) => i < n || (q.added && !listed(q)));
}

/** What plays after this one, in order (places in `queue`). Repeating the list, it goes round to what was before. */
export function coming({ queue, index }: Line, repeat: RepeatMode): number[] {
  const after = queue.map((_, i) => i).slice(index + 1);
  if (repeat !== 'all') return after;
  // Added songs play once. (Without a list, they are the list.)
  const some = queue.some(listed);
  return [...after, ...queue.map((_, i) => i).filter((i) => i < index && (!some || listed(queue[i]!)))];
}

/** Play a list, from `start` or (without one) from the top. What was waiting in the queue still comes first. */
export function begin(items: QueueItem[], start: number | undefined, shuffle: boolean, before: Line): Line {
  const queue = items.map((q, at) => ({ ...q, at }));
  const index = start ?? (shuffle ? Math.floor(Math.random() * queue.length) : 0);
  const kept = queued(before).map((q) => ({ ...q, at: undefined }));
  const line = { queue: [...queue.slice(0, index + 1), ...kept, ...queue.slice(index + 1)], index };
  return shuffle ? shuffled(line) : line;
}

/** Everything else in the list in a random order behind the song that's on. */
export function shuffled({ queue, index }: Line): Line {
  const now = queue[index]!;
  // An added song is on: the one it came after has been played as well.
  const last = listed(now) ? undefined : queue.slice(0, index).findLast(listed);
  const head = last ? [last, now] : [now];
  const first = queued({ queue, index });
  const rest = queue.filter((q) => listed(q) && !head.includes(q) && !first.includes(q));
  return { queue: [...head, ...first, ...mix(rest).map((q) => ({ ...q, added: undefined }))], index: head.length - 1 };
}

/** Another random order for what's still to come. */
export function reshuffled({ queue, index }: Line): Line {
  const from = index + 1 + waiting({ queue, index });
  return { queue: [...queue.slice(0, from), ...mix(queue.slice(from))], index };
}

/** Back to the list's own order, going on from the song that's on. */
export function unshuffled({ queue, index }: Line): Line {
  const now = queue[index]!;
  const first = queued({ queue, index });
  const list = queue.filter((q) => listed(q) && !first.includes(q)).sort((a, b) => a.at! - b.at!);
  const last = listed(now) ? now : queue.slice(0, index).findLast(listed);
  const at = last ? list.indexOf(last) + 1 : 0;
  const head = [...list.slice(0, at), ...(listed(now) ? [] : [now])];
  return { queue: [...head, ...first, ...list.slice(at)], index: head.length - 1 };
}

/** One that was kept or sent by an older Pocket: it only has the list's own order. */
export function complete(line: Line, shuffle: boolean): Line {
  if (line.queue.some((q) => listed(q) || q.added)) return line;
  const all = { ...line, queue: line.queue.map((q, at) => ({ ...q, at })) };
  return shuffle ? shuffled(all) : all;
}

/** On to the one at `i`. What's waiting in the queue isn't skipped, it comes after that. */
export function jump({ queue, index }: Line, i: number): Line {
  if (i > index) {
    const kept = queue.slice(index + 1, Math.min(i, index + 1 + waiting({ queue, index })));
    const to = queue[i]!;
    const rest = queue.filter((q) => !kept.includes(q));
    const at = rest.indexOf(to);
    return { queue: [...rest.slice(0, at + 1), ...kept, ...rest.slice(at + 1)], index: at };
  }
  // Round again: the added songs that have been played are gone.
  const some = queue.some(listed);
  const first = queued({ queue, index });
  const to = queue[i]!;
  const rest = queue.filter((q) => q === to || (!first.includes(q) && (!some || listed(q)))).map((q) => (q === to || !some ? q : { ...q, added: undefined }));
  const at = rest.indexOf(to);
  return { queue: [...rest.slice(0, at + 1), ...first, ...rest.slice(at + 1)], index: at };
}

/** It played to the end, and starts over. */
export function again(queue: QueueItem[], shuffle: boolean): Line {
  const list = queue.filter(listed).map((q) => ({ ...q, added: undefined }));
  if (!list.length) return { queue, index: 0 };
  return { queue: shuffle ? mix(list) : list.sort((a, b) => a.at! - b.at!), index: 0 };
}

/** To the song before. With songs waiting in the queue, the one that was on waits there too. */
export function stepBack({ queue, index }: Line): Line {
  const some = waiting({ queue, index }) > 0;
  return { queue: some ? queue.map((q, i) => (i === index ? { ...q, added: true } : q)) : queue, index: index - 1 };
}

/** At the end of what's waiting already. */
export function add({ queue, index }: Line, items: QueueItem[]): Line {
  const at = index + 1 + waiting({ queue, index });
  return { queue: [...queue.slice(0, at), ...items.map((q) => ({ ...q, added: true })), ...queue.slice(at)], index };
}

/** Without these (places in `queue`); never the one that's on. */
export function without({ queue, index }: Line, gone: number[]): Line {
  const keep = (i: number) => i === index || !gone.includes(i);
  return { queue: queue.filter((_, i) => keep(i)), index: queue.filter((_, i) => i < index && keep(i)).length };
}

/** `from` and `to` are places among what's `coming`. Dragged in between what's waiting in the queue, it waits there too. */
export function move(line: Line, repeat: RepeatMode, from: number, to: number): Line {
  const { queue, index } = line;
  const order = coming(line, repeat);
  if (order[from] == null || from === to || to < 0 || to >= order.length) return line;
  const n = waiting(line);
  const item = queue[order[from]!]!;
  const items = order.map((i) => queue[i]!).filter((q) => q !== item);
  const others = from < n ? n - 1 : n;
  // At the seam, each stays with its own.
  const added = to < others || (to === others && from < n) ? true : listed(item) ? undefined : item.added;
  items.splice(to, 0, { ...item, added });
  const after = queue.length - index - 1;
  if (order[from]! > index && order[to]! > index) return { queue: [...queue.slice(0, index + 1), ...items.slice(0, after)], index };
  // Across where the list starts over: what goes round is put back in front, as it plays.
  const front = items.slice(after);
  return { queue: [...front, queue[index]!, ...items.slice(0, after)], index: front.length };
}
