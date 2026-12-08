// Ported from WCPOS v2 packages/core/src/screens/main/pos/products/ui-settings-form.tsx (Tile Size and Tile Fields)
// plus components/ui-settings/columns-form.tsx (Columns) and contexts/ui-settings/use-ui-label.ts (the labels),
// MIT, WCPOS. TallyUI adds the Auto switch for `gridColumns: 'auto'`.
import type { JSX } from 'react';
import { View, type ViewProps } from 'react-native';
import { DEFAULT_CATALOGUE_TABLE_COLUMNS, DEFAULT_CATALOGUE_VIEW_STATE, DEFAULT_TILE_FIELDS, TABLE_COLUMN_CHOICES, UNDER_NAME_LINES } from '@tallyui/pos';
import type { CatalogueGridColumns, CatalogueTableColumns, TableColumnChoice, TileField, TileFields, UnderNameLine } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Slider } from '../ui/slider';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';

/** Each tile field's catalogue key, v2's `use-ui-label.ts`. */
const LABELS: Record<TileField, string> = {
  name: 'common.product_name', price: 'common.price', onSale: 'common.on_sale', categories: 'common.categories',
  sku: 'common.sku', barcode: 'common.barcode', stock: 'common.stock',
};
/** Each table column's catalogue key, v2's `use-ui-label.ts`. */
const COLUMN_LABELS: Record<TableColumnChoice, string> = {
  sku: 'common.sku', barcode: 'common.barcode', type: 'common.type', stock: 'common.stock', category: 'common.categories',
};
/** Each line under the name, v2's `ui_settings.*_under_the_name`. */
const UNDER_NAME_LABELS: Record<UnderNameLine, string> = {
  stock: 'ui_settings.stock_under_the_name', sku: 'ui_settings.sku_under_the_name',
  barcode: 'ui_settings.barcode_under_the_name', categories: 'ui_settings.categories_under_the_name',
};

/** v2's default products per row, emitted when Auto is turned off. */
const V2_TILE_SIZE = 4;

export interface CatalogueSettingsFormProps extends Omit<ViewProps, 'children'> {
  /** The products-per-row setting (default `'auto'`), from the app's CatalogueViewState. */
  gridColumns?: CatalogueGridColumns;
  onGridColumnsChange: (next: CatalogueGridColumns) => void;
  /** The saved tile fields, merged over DEFAULT_TILE_FIELDS (default: today's tile). */
  tileFields?: Partial<TileFields>;
  /** Called with a fresh, full TileFields on every switch; the form stores nothing. */
  onTileFieldsChange: (next: TileFields) => void;
  /** The saved table columns, merged over DEFAULT_CATALOGUE_TABLE_COLUMNS (default: v2's). */
  tableColumns?: { show?: Partial<CatalogueTableColumns['show']>; underName?: Partial<CatalogueTableColumns['underName']> };
  /** Draws the Columns section. Called with a fresh, full CatalogueTableColumns on every switch; the form stores nothing. */
  onTableColumnsChange?: (next: CatalogueTableColumns) => void;
  /** Draw Restore Default Settings, which emits 'auto', DEFAULT_TILE_FIELDS and the default columns (default false). */
  showReset?: boolean;
  className?: string;
  /** Default `catalogue-settings`. */
  testID?: string;
}

/**
 * v2's product settings: Tile Size (an Auto switch, then a 2 to 8 slider), a Tile Fields switch per tile word and,
 * with `onTableColumnsChange`, the table view's Columns. It emits `gridColumns` for the catalogue view state, a
 * `TileFields` for `Catalogue`'s `tileFields` and a `CatalogueTableColumns` for `usePosProductColumns`.
 *
 * ```tsx
 * <CatalogueSettingsForm gridColumns={view.gridColumns} onGridColumnsChange={setColumns}
 *   tileFields={settings['catalogue.tileFields']} onTileFieldsChange={(next) => setSetting('catalogue.tileFields', next)}
 *   tableColumns={settings['catalogue.tableColumns']} onTableColumnsChange={(next) => setSetting('catalogue.tableColumns', next)} />
 * ```
 */
export function CatalogueSettingsForm({
  gridColumns = 'auto', onGridColumnsChange, tileFields, onTileFieldsChange, tableColumns, onTableColumnsChange,
  showReset = false, className, testID = 'catalogue-settings', ...viewProps
}: CatalogueSettingsFormProps): JSX.Element {
  const t = useT();
  const merged: TileFields = { ...DEFAULT_TILE_FIELDS, ...tileFields };
  const columns: CatalogueTableColumns = {
    show: { ...DEFAULT_CATALOGUE_TABLE_COLUMNS.show, ...tableColumns?.show },
    underName: { ...DEFAULT_CATALOGUE_TABLE_COLUMNS.underName, ...tableColumns?.underName },
  };
  const auto = gridColumns === 'auto';
  return (
    <View testID={testID} className={cn('gap-1', className)} {...viewProps}>
      <Text role="heading" aria-level={4} className="pb-1 text-base font-semibold">{t('common.tile_size')}</Text>
      <View className="flex-row items-center gap-3 py-1">
        <Switch testID={`${testID}-auto`} accessibilityLabel={t('common.auto')} checked={auto}
          onCheckedChange={(on) => onGridColumnsChange(on ? 'auto' : V2_TILE_SIZE)} />
        <Text className="flex-1">{t('common.auto')}</Text>
      </View>
      {auto ? null : (
        <View className="flex-row items-center gap-3 py-1">
          <Slider testID={`${testID}-tile-size`} accessibilityLabel={t('common.tile_size')} className="flex-1"
            value={gridColumns} min={2} max={8} step={1}
            onValueChange={(n) => onGridColumnsChange(n as CatalogueGridColumns)} /* snapped to 2..8, step 1 */ />
          <Text className="w-6 text-right tabular-nums">{String(gridColumns)}</Text>
        </View>
      )}
      <Text role="heading" aria-level={4} className="pb-1 pt-3 text-base font-semibold">{t('common.tile_fields')}</Text>
      {(Object.keys(DEFAULT_TILE_FIELDS) as TileField[]).map((field) => {
        const label = t(LABELS[field]);
        return (
          <View key={field} className="flex-row items-center gap-3 py-1">
            <Switch testID={`${testID}-field-${field}`} accessibilityLabel={label} checked={merged[field]}
              onCheckedChange={(on) => onTileFieldsChange({ ...merged, [field]: on })} />
            <Text className="flex-1">{label}</Text>
          </View>
        );
      })}
      {onTableColumnsChange ? (
        <View testID={`${testID}-columns`}>
          <Text role="heading" aria-level={4} className="pb-1 pt-3 text-base font-semibold">{t('common.columns')}</Text>
          <View className="py-1">
            <Text>{t('common.product_name')}</Text>
            {UNDER_NAME_LINES.map((line) => {
              const label = t(UNDER_NAME_LABELS[line]);
              return (
                <View key={line} className="flex-row items-center gap-3 pt-2 pl-10">
                  <Switch size="sm" testID={`${testID}-under-name-${line}`} accessibilityLabel={label} checked={columns.underName[line]}
                    onCheckedChange={(on) => onTableColumnsChange({ ...columns, underName: { ...columns.underName, [line]: on } })} />
                  <Text className="flex-1 text-sm">{label}</Text>
                </View>
              );
            })}
          </View>
          {TABLE_COLUMN_CHOICES.map((id) => {
            const label = t(COLUMN_LABELS[id]);
            return (
              <View key={id} className="flex-row items-center gap-3 py-1">
                <Switch testID={`${testID}-column-${id}`} accessibilityLabel={label} checked={columns.show[id]}
                  onCheckedChange={(on) => onTableColumnsChange({ ...columns, show: { ...columns.show, [id]: on } })} />
                <Text className="flex-1">{label}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
      {showReset ? (
        <Button variant="outline" testID={`${testID}-reset`} className="mt-2 self-start" onPress={() => {
          onGridColumnsChange(DEFAULT_CATALOGUE_VIEW_STATE.gridColumns);
          onTileFieldsChange({ ...DEFAULT_TILE_FIELDS });
          onTableColumnsChange?.({ show: { ...DEFAULT_CATALOGUE_TABLE_COLUMNS.show }, underName: { ...DEFAULT_CATALOGUE_TABLE_COLUMNS.underName } });
        }}>
          <Text>{t('common.restore_default_settings')}</Text>
        </Button>
      ) : null}
    </View>
  );
}
