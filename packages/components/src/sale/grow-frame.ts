// Port of WCPOS v2 (monorepo main) packages/components/src/grow-keypad/frame.ts; MIT, WCPOS.

/** What lands on the trigger: the panel's 1 px outer border plus the stepper row, v2's 48 px cells and their 1 px hairline,
 * so the 48 px cells centre on it growing either way (v2 lands its 48 px ROW). */
export const LANDING = 50;

/**
 * Where the panel opens, measured once per open: `sideOffset` against the trigger's bottom (growing down) or top (growing
 * up). The first row lands on the trigger when the panel fits below it, else above it; fitting neither, it opens the way
 * with more room and slides along it until every key is inside the window.
 */
export function growFrame(box: { top: number; height: number } | undefined, panelHeight: number, windowHeight: number):
  { grow: 'down' | 'up'; offset: number } {
  const height = box?.height ?? 0;
  const inset = (LANDING - height) / 2;
  const offset = -(height + inset);
  if (!box) return { grow: 'down', offset };
  const top = box.top - inset; // the landing row's top edge, on the trigger
  const bottom = box.top + height + inset; // and its bottom edge
  if (top + panelHeight <= windowHeight) return { grow: 'down', offset };
  if (bottom - panelHeight >= 0) return { grow: 'up', offset };
  if (windowHeight - top >= bottom) return { grow: 'down', offset: offset + Math.max(0, windowHeight - panelHeight) - top };
  return { grow: 'up', offset: box.top - Math.min(windowHeight, panelHeight) };
}
