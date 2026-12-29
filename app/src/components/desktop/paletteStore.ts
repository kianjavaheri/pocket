import { create } from 'zustand';

interface Asked {
  /** It opens in a tab of its own (the + in the tab bar), in this tab group if there's one. */
  tab?: boolean;
  groupId?: string;
}

/** The search bar that finds everything and does things (⌘K): Palette.tsx. Null: put away. */
export const usePalette = create<{ asked: Asked | null }>(() => ({ asked: null }));

export const openPalette = (asked: Asked = {}) => usePalette.setState({ asked });
export const closePalette = () => usePalette.setState({ asked: null });
