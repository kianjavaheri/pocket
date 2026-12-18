// iOS Home Screen icon. The default icon (app.json `icon`) is the dark tile; "Light" is an
// expo-alternate-app-icons alternate. The OS remembers the choice, so nothing of ours to persist.
import { getAppIconName, setAlternateAppIcon, supportsAlternateIcons } from 'expo-alternate-app-icons';

export type AppIcon = 'dark' | 'light';

export const appIconSupported = supportsAlternateIcons;

export const currentAppIcon = (): AppIcon => (supportsAlternateIcons && getAppIconName() === 'Light' ? 'light' : 'dark');

export async function setAppIcon(icon: AppIcon): Promise<void> {
  await setAlternateAppIcon(icon === 'light' ? 'Light' : null);
}

export function restoreAppIcon() {}
