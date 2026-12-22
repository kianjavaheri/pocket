// When each track was last played on this device (for smart shuffle). Local only.
import { kv } from './storage';

const KEY = 'pocket.played';
let played: Record<string, number> = {};
const listeners = new Set<() => void>();
/** Runs `fn` whenever something is played; returns a stop function. */
export function onPlayed(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
void kv.get<Record<string, number>>(KEY).then((p) => {
  if (p) played = { ...p, ...played };
  listeners.forEach((fn) => fn());
});

export const lastPlayed = (trackId: string) => played[trackId] ?? 0;

export function markPlayed(trackId: string) {
  played[trackId] = Date.now();
  void kv.set(KEY, played);
  listeners.forEach((fn) => fn());
}

/** Track ids played on this device, most recent first. */
export const recentlyPlayed = () =>
  Object.entries(played)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
