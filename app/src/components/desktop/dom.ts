/**
 * react-native-web forwards DOM events/attributes that React Native's types don't know about
 * (onContextMenu, onPointerDown, dataSet…). This keeps the casts in one place. It drops `title`, so that
 * goes along as the tooltip's own attribute (tooltips.ts).
 */
export const dom = ({ title, ...props }: Record<string, unknown>) => (title ? { ...props, dataSet: { hint: title, ...(props.dataSet as object) } } : props) as object;

/** For labels in controls: dragging across them mustn't select text. */
export const noSelect = { userSelect: 'none', WebkitUserSelect: 'none' } as object;

/**
 * Pointer handlers that stop the browser's default (to drag without selecting text) also stop it from
 * moving the focus. Call this there, so a field you were typing in still saves and lets go of the keyboard.
 */
export function leaveField() {
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) el.blur();
}

/** Marks an element as a window drag handle in the Tauri desktop app (no-op in a browser). */
export const dragRegion = dom({ dataSet: { tauriDragRegion: '' } });

export function installFocusStyle() {
  if (typeof document === 'undefined' || document.getElementById('pocket-focus')) return;
  const style = document.createElement('style');
  style.id = 'pocket-focus';
  // What the keyboard is on. The browser's own ring is blue. (`:where`: anything with a style of its own keeps it.)
  style.textContent = ':where(:focus-visible) { outline: 2px solid rgba(242, 239, 230, 0.6); outline-offset: 2px; }';
  document.head.appendChild(style);
}

/**
 * Windows (and Linux) draw classic gray scrollbars with arrow buttons. Swap them for thin overlay-style
 * thumbs that only show while the pointer is over the scrolling area. macOS already does this natively,
 * and styling ::-webkit-scrollbar there would turn its overlay scrollbars into permanent ones.
 */
export function installScrollbarStyle() {
  if (typeof document === 'undefined' || /Mac|iPhone|iPad/i.test(navigator.platform)) return;
  if (document.getElementById('pocket-scrollbars')) return;
  const style = document.createElement('style');
  style.id = 'pocket-scrollbars';
  style.textContent = `
    :root { color-scheme: dark; }
    ::-webkit-scrollbar { width: 10px; height: 10px; background: transparent; }
    ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
    ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
    ::-webkit-scrollbar-thumb {
      min-height: 40px; border-radius: 5px; border: 3px solid transparent;
      background-clip: padding-box; background-color: transparent;
    }
    *:hover::-webkit-scrollbar-thumb { background-color: rgba(255, 255, 255, 0.13); }
    ::-webkit-scrollbar-thumb:hover { background-color: rgba(255, 255, 255, 0.24); }
    ::-webkit-scrollbar-thumb:active { background-color: rgba(255, 255, 255, 0.3); }
    [data-page-thumb]::after { content: ''; position: absolute; top: 0; bottom: 0; left: 4px; right: 4px; border-radius: 2px; }
    [data-page-scroll]:hover > [data-page-thumb]::after { background-color: rgba(255, 255, 255, 0.2); }
    [data-page-thumb]:hover::after { background-color: rgba(255, 255, 255, 0.34) !important; }
    [data-page-thumb]:active::after { background-color: rgba(255, 255, 255, 0.44) !important; }
  `;
  document.head.appendChild(style);
}
