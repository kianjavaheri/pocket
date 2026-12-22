import { Platform } from 'react-native';
import { create } from 'zustand';

import { isDesktop } from './desktop';
import { kv } from './storage';

/** Where songs you add go: the cloud (every device), only this device, or ask each time. */
export type UploadTo = 'cloud' | 'device' | 'ask';

const KEY = 'pocket.uploadTo';

export const useUploadTo = create<{ to: UploadTo; set: (to: UploadTo) => void }>((set) => ({
  to: 'cloud',
  set: (to) => {
    set({ to });
    void kv.set(KEY, to);
  },
}));

void kv.get<UploadTo>(KEY).then((to) => {
  if (to === 'cloud' || to === 'device' || to === 'ask') useUploadTo.setState({ to });
});

/** "this iPhone", "this computer", "this browser". */
export const thisDevice = Platform.OS === 'ios' ? 'this iPhone' : isDesktop ? 'this computer' : Platform.OS === 'web' ? 'this browser' : 'this device';
