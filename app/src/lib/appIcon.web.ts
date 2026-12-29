// Desktop app icon (Dock/Finder on macOS, window + taskbar on Windows). The bundle ships the dark
// tile; a light choice is stored here and re-applied at launch, since an app update resets it.
import { isDesktop, isMacDesktop } from './desktop';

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
  // On Windows the dark one too: its shortcuts go on showing the icon of an older Pocket otherwise.
  if (isDesktop && !isMacDesktop) void setAppIcon(currentAppIcon()).catch(() => {});
  else if (currentAppIcon() === 'light') void setAppIcon('light').catch(() => {});
}
