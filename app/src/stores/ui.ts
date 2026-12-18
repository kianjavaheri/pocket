import { type ReactNode, useEffect } from 'react';
import { create } from 'zustand';

export interface SheetAction {
  label: string;
  icon?: ReactNode;
  destructive?: boolean;
  selected?: boolean;
  /** Draw a divider above this item (desktop menus). */
  separatorBefore?: boolean;
  onPress: () => void;
}

export type Dialog =
  | { kind: 'actions'; title?: string; subtitle?: string; actions: SheetAction[] }
  | {
      kind: 'prompt';
      title: string;
      placeholder?: string;
      initial?: string;
      confirmLabel?: string;
      multiline?: boolean;
      resolve: (v: string | null) => void;
    }
  | { kind: 'confirm'; title: string; message?: string; confirmLabel?: string; destructive?: boolean; resolve: (v: boolean) => void }
  | {
      kind: 'custom';
      title?: string;
      render: () => ReactNode;
      /** Desktop popover width. */
      width?: number;
      /** Desktop: a centered window you can drag by its title, not a popover. */
      panel?: boolean;
      /** Desktop: a centered dialog card (like prompt/confirm) instead of a pointer popover. */
      centered?: boolean;
    };

interface UiState {
  dialog: Dialog | null;
  /** Current route, mirrored from the router so non-component code can read it. */
  path: string;
  /**
   * Mounted dialog hosts, innermost last. iOS can't present a modal from the root while a native
   * sheet (the track screen) is up, so sheets mount their own host and the top one renders.
   */
  hosts: string[];
  toast: { id: number; message: string } | null;
  close(): void;
  showToast(message: string): void;
}

export const useUi = create<UiState>((set, get) => ({
  dialog: null,
  path: '/',
  hosts: [],
  toast: null,
  close() {
    const d = get().dialog;
    if (d?.kind === 'prompt') d.resolve(null);
    if (d?.kind === 'confirm') d.resolve(false);
    set({ dialog: null });
  },
  showToast(message) {
    const id = Date.now();
    set({ toast: { id, message } });
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 2600);
  },
}));

export const ui = {
  actions(opts: { title?: string; subtitle?: string; actions: SheetAction[] }) {
    useUi.setState({ dialog: { kind: 'actions', ...opts } });
  },
  custom(opts: { title?: string; render: () => ReactNode; width?: number; panel?: boolean; centered?: boolean }) {
    useUi.setState({ dialog: { kind: 'custom', ...opts } });
  },
  prompt(opts: { title: string; placeholder?: string; initial?: string; confirmLabel?: string; multiline?: boolean }) {
    return new Promise<string | null>((resolve) => useUi.setState({ dialog: { kind: 'prompt', ...opts, resolve } }));
  },
  confirm(opts: { title: string; message?: string; confirmLabel?: string; destructive?: boolean }) {
    return new Promise<boolean>((resolve) => useUi.setState({ dialog: { kind: 'confirm', ...opts, resolve } }));
  },
  dismiss() {
    useUi.setState({ dialog: null });
  },
  toast(message: string) {
    useUi.getState().showToast(message);
  },
};

export function useDialogHost(scope: string) {
  useEffect(() => {
    useUi.setState((s) => ({ hosts: [...s.hosts, scope] }));
    return () => useUi.setState((s) => ({ hosts: s.hosts.filter((h) => h !== scope) }));
  }, [scope]);
  return useUi((s) => (s.hosts.length ? s.hosts[s.hosts.length - 1] === scope : scope === 'root'));
}
