import type { DeviceKind } from '@shared/devices';
import * as Device from 'expo-device';

/** What this device is called in the list on the others. (iOS only gives "iPhone" for the name you gave it.) */
export const deviceKind: DeviceKind = 'phone';
export async function deviceLabel(): Promise<string> {
  return Device.modelName ?? 'iPhone';
}
