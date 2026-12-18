// Desktop app icon (Dock/Finder on macOS, window + taskbar on Windows). The bundle ships the dark
// tile; a light choice is stored here and re-applied at launch, since an app update resets it.
import { isDesktop } from './desktop';

export type AppIcon = 'dark' | 'light';

const KEY = 'pocket.appIcon';

export const appIconSupported = isDesktop;

export const currentAppIcon = (): AppIcon => (isDesktop && localStorage.getItem(KEY) === 'light' ? 'light' : 'dark');

export async function setAppIcon(icon: AppIcon): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_app_icon', { variant: icon });
  localStorage.setItem(KEY, icon);
}

export function restoreAppIcon() {
  if (currentAppIcon() === 'light') void setAppIcon('light').catch(() => {});
}
