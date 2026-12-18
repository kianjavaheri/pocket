import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

type Native = {
  setSession(token: string | null, apiUrl: string): void;
  setWidgetData(json: string): boolean;
  takePendingAction(): string | null;
};

// iOS only, and optional so a JS bundle newer than the installed build still runs.
const native = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('PocketShared') : null;

/** Lets the share extension upload as the signed-in user (null on sign-out). */
export function shareSession(token: string | null, apiUrl: string) {
  try {
    native?.setSession(token, apiUrl);
  } catch {}
}

/** Hands the widget a fresh snapshot. True if it changed. */
export function setWidgetData(json: string): boolean {
  try {
    return native?.setWidgetData(json) ?? false;
  } catch {
    return false;
  }
}

/** What a Siri shortcut asked for while the app was launching ("playLatest"), once. */
export function takePendingAction(): string | null {
  try {
    return native?.takePendingAction() ?? null;
  } catch {
    return null;
  }
}
