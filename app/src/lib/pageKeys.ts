/**
 * Shortcuts of the page that's open (the editor's). Asked before the app's own ones; answers true for
 * the keys it used.
 */
export const pageKeys: { current: ((e: KeyboardEvent) => boolean) | null } = { current: null };
