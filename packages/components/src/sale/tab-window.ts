/** v2 cart/tab-window.ts TAB_MIN: every tab remains a touch target even when its label is short. */
export const TAB_MIN = 96;

/** Where the open-sale strip scrolls so its current tab is in view (v2 cart/tab-window.ts). */
export interface TabWindow {
  rowWidth: number;
  contentWidth: number;
  tabX: number;
  tabWidth: number;
  /** The x of the tab before the current one, if there is one. */
  previousX?: number;
}

/** Wide: the current tab sits in the middle of the row; the row cannot scroll past either end (v2). */
export function centredOffset({ rowWidth, contentWidth, tabX, tabWidth }: TabWindow): number {
  return Math.max(0, Math.min(tabX + tabWidth / 2 - rowWidth / 2, contentWidth - rowWidth));
}

/** Phone: the row starts at a tab's start, never through a tab. The tab before the current one leads when the current one
 * still fits whole beside it; otherwise the current one leads. The row cannot scroll past its end (v2). */
export function leadingOffset({ rowWidth, contentWidth, tabX, tabWidth, previousX }: TabWindow): number {
  const start = previousX !== undefined && tabX + tabWidth - previousX <= rowWidth ? previousX : tabX;
  return Math.max(0, Math.min(start, contentWidth - rowWidth));
}

/** Web reports size changes, not sibling moves: sum widths in mounted order, up to the first tab not measured yet (v2). */
export function tabOffsets(ids: readonly string[], widths: ReadonlyMap<string, number>): Map<string, { x: number; width: number }> {
  const offsets = new Map<string, { x: number; width: number }>();
  let x = 0;
  for (const id of ids) {
    const width = widths.get(id);
    if (width === undefined) break;
    offsets.set(id, { x, width });
    x += width;
  }
  return offsets;
}
