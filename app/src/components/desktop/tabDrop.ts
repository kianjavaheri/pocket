// Where a dragged tab or group lands. Only the pointer's place along the strip counts, so a drop works
// anywhere near a gap, not just on a tab.
import type { StripItem } from './tabs';

export interface Span {
  left: number;
  right: number;
}
export type StripSpan =
  | (Span & { kind: 'tab'; id: string })
  /** `chip`: the coloured label. `tabs`: the ones showing (none when it's folded). */
  | (Span & { kind: 'group'; id: string; chip: Span; firstTabId: string | null; tabs: (Span & { id: string })[] });

export type DropTarget = { kind: 'group-add'; groupId: string; beforeTabId: string | null } | { kind: 'strip'; before: StripItem | null };

const mid = (s: Span) => (s.left + s.right) / 2;
/** This much of a group's label, from the left, means "in front of the group". */
const CHIP_EDGE = 0.45;

export function dropTarget(dragging: { kind: 'tab' | 'group'; id: string }, x: number, strip: StripSpan[]): DropTarget {
  for (const item of strip) {
    const self = item.kind === dragging.kind && item.id === dragging.id;
    const before: DropTarget = { kind: 'strip', before: { kind: item.kind, id: item.id } };
    if (item.kind === 'tab' || dragging.kind === 'group') {
      if (!self && x < mid(item)) return before;
      continue;
    }
    if (x < item.chip.left + (item.chip.right - item.chip.left) * CHIP_EDGE) return before;
    if (x > item.right) continue;
    if (x <= item.chip.right) return { kind: 'group-add', groupId: item.id, beforeTabId: item.firstTabId };
    const next = item.tabs.find((t) => x < mid(t));
    return { kind: 'group-add', groupId: item.id, beforeTabId: next?.id ?? null };
  }
  return { kind: 'strip', before: null };
}
