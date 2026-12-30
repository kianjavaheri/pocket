import type { DeviceInfo } from '@shared/devices';

import { deviceKind, deviceLabel } from './deviceInfo';
import { kv } from './storage';

const ID_KEY = 'pocket.deviceId';

async function find(): Promise<DeviceInfo> {
  let id = await kv.get<string>(ID_KEY);
  if (!id) {
    id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    void kv.set(ID_KEY, id).catch(() => {});
  }
  return { id, name: await deviceLabel(), kind: deviceKind };
}

let me: Promise<DeviceInfo> | undefined;
/** This device, as the others know it. The id stays the same between launches. */
export const whoAmI = () => (me ??= find());
