/**
 * Which columns, and which lines under the product name, the catalogue's table view shows. Device-local, kept in
 * app_settings as `catalogue.tableColumns`. v2 provenance: WCPOS monorepo
 * `core/src/screens/main/contexts/ui-settings/initial-settings.json` (`pos-products.columns`) and
 * `core/src/screens/main/components/ui-settings/columns-form.tsx`. The default is v2's: the SKU, Barcode, Type and
 * Stock columns off; under the name, stock and categories on, sku and barcode off. Name and price always show.
 * The Categories column is a TallyUI addition, not in v2, and is off by default.
 *
 * The ids are kept in step with `@tallyui/components` `PosProductColumnsOptions` (`product/pos-product-columns.tsx`);
 * pos cannot import components, so a stored value passes straight to `usePosProductColumns`.
 */
export const TABLE_COLUMN_CHOICES = ['sku', 'barcode', 'type', 'stock', 'category'] as const;
export const UNDER_NAME_LINES = ['stock', 'sku', 'barcode', 'categories'] as const; // v2 order
export type TableColumnChoice = (typeof TABLE_COLUMN_CHOICES)[number];
export type UnderNameLine = (typeof UNDER_NAME_LINES)[number];
export interface CatalogueTableColumns {
  readonly show: Readonly<Record<TableColumnChoice, boolean>>;
  readonly underName: Readonly<Record<UnderNameLine, boolean>>;
}

export const DEFAULT_CATALOGUE_TABLE_COLUMNS: CatalogueTableColumns = Object.freeze({
  show: Object.freeze({ sku: false, barcode: false, type: false, stock: false, category: false }),
  underName: Object.freeze({ stock: true, sku: false, barcode: false, categories: true }),
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Each id takes the stored sub-object's own boolean, else its default. */
function pick<Id extends string>(ids: readonly Id[], stored: unknown, defaults: Readonly<Record<Id, boolean>>): Record<Id, boolean> {
  const picked = {} as Record<Id, boolean>;
  for (const id of ids) {
    const own = isPlainObject(stored) && Object.hasOwn(stored, id) ? stored[id] : undefined;
    picked[id] = typeof own === 'boolean' ? own : defaults[id];
  }
  return picked;
}

/**
 * A fresh, full value: each known id takes the stored boolean, else its default, so a value stored before an id was
 * added keeps its switches. Unknown ids and keys (including `name` and `price`) are dropped; a non-object (including
 * an array) gives `undefined`.
 */
export function normalizeCatalogueTableColumns(value: unknown): CatalogueTableColumns | undefined {
  if (!isPlainObject(value)) return undefined;
  return {
    show: pick(TABLE_COLUMN_CHOICES, value.show, DEFAULT_CATALOGUE_TABLE_COLUMNS.show),
    underName: pick(UNDER_NAME_LINES, value.underName, DEFAULT_CATALOGUE_TABLE_COLUMNS.underName),
  };
}
