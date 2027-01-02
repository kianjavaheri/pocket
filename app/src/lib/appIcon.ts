// iOS Home Screen icon. The default icon (app.json `icon`) is the dark tile; the others are
// expo-alternate-app-icons alternates (mono: the ball in the color of the ring). The OS remembers the choice, so nothing of ours to persist.
import { getAppIconName, setAlternateAppIcon, supportsAlternateIcons } from 'expo-alternate-app-icons';

export type AppIcon = 'dark' | 'light' | 'dark-mono' | 'light-mono';
/** As they're called in app.json. */
const NAMES: Record<Exclude<AppIcon, 'dark'>, string> = { light: 'Light', 'dark-mono': 'DarkMono', 'light-mono': 'LightMono' };

export const appIconSupported = supportsAlternateIcons;

export function currentAppIcon(): AppIcon {
  const name: string | null = supportsAlternateIcons ? getAppIconName() : null;
  return (Object.keys(NAMES) as (keyof typeof NAMES)[]).find((k) => NAMES[k] === name) ?? 'dark';
}

export async function setAppIcon(icon: AppIcon): Promise<void> {
  // (Its type is made from app.json when the iPhone app is built.)
  await setAlternateAppIcon((icon === 'dark' ? null : NAMES[icon]) as Parameters<typeof setAlternateAppIcon>[0]);
}

export function restoreAppIcon() {}
