// Native (iOS) build: there's no desktop app around it (see desktop.web.ts).
import { create } from 'zustand';

export const isDesktop = false;
export const isMacDesktop = false;
export const modKey = '⌘';
export const shiftKeys = (key: string) => `⇧⌘${key}`;

/** Opening at login, and staying open with the window closed. */
export const useBackground = create(() => ({ openAtLogin: false, keepRunning: false }));
export async function loadBackground(): Promise<void> {}
export async function setBackground(_patch: { openAtLogin?: boolean; keepRunning?: boolean }): Promise<void> {}
export async function openOutside(_link: string): Promise<void> {}
export function installZoomShortcuts() {
  return () => {};
}
