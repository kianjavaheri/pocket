// Notifications from the computer itself, for when Pocket is open but not what you're looking at.
import { create } from 'zustand';

import { ui } from '@/stores/ui';
import { isDesktop } from './desktop';

const KEY = 'pocket.notifications';
const inBrowser = typeof window !== 'undefined' && 'Notification' in window;
export const canNotify = isDesktop || inBrowser;

// The app may from the start (the system asks once, by itself); a browser only after being asked.
const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
export const useNotifications = create<{ on: boolean }>(() => ({ on: isDesktop ? saved !== 'off' : saved === 'on' && inBrowser && Notification.permission === 'granted' }));

export async function setNotifications(on: boolean): Promise<void> {
  if (on && !isDesktop && (await Notification.requestPermission()) !== 'granted') {
    return ui.toast('Your browser doesn’t let Pocket send notifications. You can change that in its settings for this site.');
  }
  localStorage.setItem(KEY, on ? 'on' : 'off');
  useNotifications.setState({ on });
}

export async function notify(title: string, body: string): Promise<void> {
  if (!useNotifications.getState().on || (document.visibilityState === 'visible' && document.hasFocus())) return;
  try {
    if (isDesktop) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('notify', { title, body });
      return;
    }
    // One per message, however many tabs are open.
    const n = new Notification(title, { body, tag: `${title}|${body}`, icon: '/favicon.ico' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // A desktop app from before this.
  }
}
