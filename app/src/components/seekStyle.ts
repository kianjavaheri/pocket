import { create } from 'zustand';

import { kv } from '@/lib/storage';

/** How the track page shows progress: the song's waveform, or a plain line with a ball. */
export type SeekStyle = 'waveform' | 'line';

const KEY = 'pocket.seekStyle';

export const useSeekStyle = create<{ style: SeekStyle; set: (s: SeekStyle) => void }>((set) => ({
  style: 'waveform',
  set: (style) => {
    set({ style });
    void kv.set(KEY, style);
  },
}));

void kv.get<SeekStyle>(KEY).then((s) => {
  if (s === 'line' || s === 'waveform') useSeekStyle.setState({ style: s });
});
