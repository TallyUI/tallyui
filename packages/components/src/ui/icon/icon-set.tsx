// The generic icon names and the set switch, after WCPOS v2 (MIT, WCPOS):
// packages/components/scripts/icons/vocabulary.json and src/icon (ICON_SETS[useIconSet()][name]).
import { createContext, useContext, type ComponentType, type JSX, type ReactNode } from 'react';
import type { SvgProps } from 'react-native-svg';

/** The icon names TallyUI draws: WCPOS v2's names by meaning (vocabulary.json), so v2's family maps apply by key;
 * `copy` is TallyUI's own, since v2 has no copy glyph. */
export const ICON_NAMES = [
  'alert', 'arrowDown', 'arrowUp', 'address', 'addCustomer', 'backspace', 'calendar', 'card', 'cart', 'cartDone', 'cash', 'cashier', 'category', 'check', 'chevronDown', 'chevronLeft', 'chevronRight',
  'chevronUp',
  'close', 'copy', 'currency', 'customer', 'customers', 'desktop', 'discount', 'dragHandle', 'edit', 'featured', 'filters', 'gift', 'globe', 'health', 'help', 'info', 'invoice', 'lock', 'menu', 'minus', 'moon', 'more',
  'note', 'openExternal', 'plus', 'print', 'product', 'receipt', 'refresh', 'register', 'reports', 'scan', 'search', 'settings', 'shipping', 'store', 'sun', 'support',
  'tag', 'trash', 'viewGrid', 'viewList', 'warehouse', 'warning', 'wordpress',
] as const;
export type IconName = (typeof ICON_NAMES)[number];
/** One full SVG component per name, as v2's `IconSet`. It is drawn with the caller's width, height and color, and with
 * strokeWidth only when the caller passed one. A name the set leaves out keeps TallyUI's own drawing, so adding a name
 * to ICON_NAMES never breaks a set. */
export type IconSet = Readonly<Partial<Record<IconName, ComponentType<SvgProps>>>>;

const IconSetContext = createContext<IconSet | null>(null);

/** Draws every built-in glyph below it from `set`; `null` (or no provider) keeps TallyUI's own drawings. */
export function IconSetProvider({ set, children }: { set: IconSet | null; children: ReactNode }): JSX.Element {
  return <IconSetContext.Provider value={set}>{children}</IconSetContext.Provider>;
}

/** The icon set in force, or null for TallyUI's own drawings. */
export function useIconSet(): IconSet | null {
  return useContext(IconSetContext);
}
