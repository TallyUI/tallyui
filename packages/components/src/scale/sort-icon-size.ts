import { useScale } from './scale-provider';

/** v2's SortIcon is `<Icon size="xs">` (sort-icon/index.tsx:18-20) and v2's xs is `size-3.5` (icon/index.tsx:28):
 * 3.5 spacing units, so 14 px at Regular and following the density step. */
export const SORT_ICON_UNITS = 3.5;

/** The sort chevron's px size at the current density step. */
export function useSortIconSize(): number {
  return SORT_ICON_UNITS * useScale().variables['--spacing'];
}

/** v2's row chevron is `<Icon name="chevronRight" />` at its default size, `size-4.5` (icon/index.tsx ICON_SIZE):
 * 4.5 spacing units, so 18 px at Regular and following the density step. */
export const ROW_CHEVRON_UNITS = 4.5;

/** A row-ending chevron's px size at the current density step. */
export function useRowChevronSize(): number {
  return ROW_CHEVRON_UNITS * useScale().variables['--spacing'];
}

/** v2's `<IconButton size="sm">` open caret uses `ICON_SIZE.sm` (`size-4`),
 * 4 spacing units, so 16 px at Regular and following the density step. */
export const TABLE_CARET_UNITS = 4;

/** A table open caret's px size at the current density step. */
export function useTableCaretSize(): number {
  return TABLE_CARET_UNITS * useScale().variables['--spacing'];
}
