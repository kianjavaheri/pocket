/**
 * react-native-web forwards DOM events/attributes that React Native's types don't know about
 * (onContextMenu, onPointerDown, dataSet…). This keeps the casts in one place.
 */
export const dom = (props: Record<string, unknown>) => props as object;

/** Marks an element as a window drag handle in the Tauri desktop app (no-op in a browser). */
export const dragRegion = dom({ dataSet: { tauriDragRegion: '' } });
