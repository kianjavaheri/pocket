// When each track was last played on this device (for smart shuffle). Local only.
import { kv } from './storage';

const KEY = 'pocket.played';
let played: Record<string, number> = {};
void kv.get<Record<string, number>>(KEY).then((p) => {
  if (p) played = { ...p, ...played };
});

export const lastPlayed = (trackId: string) => played[trackId] ?? 0;

export function markPlayed(trackId: string) {
  played[trackId] = Date.now();
  void kv.set(KEY, played);
}
