import { create } from 'zustand';

import { kv } from '@/lib/storage';

const KEY = 'pocket.showBars';

/** Bar lines and numbers on the waveform. Without them a loop's edges go anywhere, not only on a bar. */
export const useBarsShown = create<{ on: boolean; toggle: () => void }>((set, get) => ({
  on: true,
  toggle: () => {
    const on = !get().on;
    set({ on });
    void kv.set(KEY, on);
  },
}));

void kv.get<boolean>(KEY).then((on) => {
  if (on === false) useBarsShown.setState({ on });
});
