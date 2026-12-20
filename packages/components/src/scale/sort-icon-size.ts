import { useScale } from './scale-provider';

/** v2's SortIcon is `<Icon size="xs">` (sort-icon/index.tsx:18-20) and v2's xs is `size-3.5` (icon/index.tsx:28):
 * 3.5 spacing units, so 14 px at Regular and following the density step. */
export const SORT_ICON_UNITS = 3.5;

/** The sort chevron's px size at the current density step. */
export function useSortIconSize(): number {
  return SORT_ICON_UNITS * useScale().variables['--spacing'];
}
