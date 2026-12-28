import type { DeviceKind } from '@shared/devices';

import { isDesktop } from './desktop';

export const deviceKind: DeviceKind = isDesktop ? 'computer' : 'browser';

/** The desktop app knows the computer's name; a browser only knows what it is. */
export async function deviceLabel(): Promise<string> {
  const ua = navigator.userAgent;
  const on = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'computer';
  if (isDesktop) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const name = (await invoke<string>('device_name')).trim();
      if (name) return name;
    } catch {
      // A desktop app from before this.
    }
    return on === 'Windows' ? 'Windows PC' : on;
  }
  const browser = /Edg/.test(ua) ? 'Edge' : /OPR/.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${on}`;
}
