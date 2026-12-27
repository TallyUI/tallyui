import { useMemo, useState, type JSX, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { FlatList, Platform, Pressable, View, useWindowDimensions, type ViewProps } from 'react-native';
import { useProductTraits, useTraitContext, useStockOverlaid, type ProductTraits, type TraitContext } from '@tallyui/core';
import { productSortValue, sortProducts, type ProductSort, type ProductSortValue } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { ColumnResizeHandle, useColumnWidths } from '../lib/column-resize';
import { draws } from '../lib/draws';
import { usePreventedEnter } from '../lib/prevented-enter';
import { useT } from '../i18n';
import en from '../i18n/locales/en/components.json';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, Text, VStack, IconButton, PlusIcon, ChevronRightIcon,
  ChevronDownIcon, ChevronUpIcon, ListRow, Skeleton, skeletonCount } from '../ui';
import { MinTargetBand } from '../scale/min-target';
import { useRowChevronSize, useSortIconSize } from '../scale/sort-icon-size';
import { usePointer } from '../scale/use-pointer';
import { ProductImage } from './product-image';
import { ProductTitle } from './product-title';
import { ProductSku } from './product-sku';
import { ProductPrice } from './product-price';
import { PHONE_PRICE_RANGE_SEPARATOR } from './price-range';
import { ProductStockBadge } from './product-stock-badge';
import { InCartBadge } from './in-cart-badge';

// Limit initial mounts for a 2,000-product catalogue to eight rows.
const INITIAL_ROWS = 8;
// Keep each render batch small for a 2,000-product catalogue.
const BATCH_ROWS = 8;
// Keep nearby rows mounted without rendering the whole 2,000-product catalogue.
const WINDOW_SIZE = 5;
// WCPOS v2's useIsPhone and CustomersList: narrower than 768 is a phone.
const TABLE_MIN_WIDTH = 768;

// v2 PosterThumb sizes: sm (size-10) under a fine pointer, md (size-14) under a coarse one.
const THUMB_FINE = 40;
const THUMB_COARSE = 56;
// The thumbnail column adds the cells' px-3 (12 px each side) to the image.
const CELL_PAD_X = 24;
// The add column: a 40 px md IconButton centred with 8 px either side.
const ACTION_WIDTH = 56;
// The table has no row height constant, so skeleton rows are drawn and counted at v2's DataTableSkeleton figure (48), or taller with the thumbnail.
const SKELETON_ROW_HEIGHT = 48;
// A skeleton row with the thumbnail: the image plus the cell's py-1.5 (12 px) and the row's 1 px border.
const SKELETON_THUMB_PAD = 13;

// Place column content horizontally inside column-direction Views.
const ALIGN = { left: 'items-start', center: 'items-center', right: 'items-end' } as const;
// The stretched sort button carries the head's alignment (v2 header.tsx:37-48).
const JUSTIFY = { left: 'justify-start', center: 'justify-center', right: 'justify-end' } as const;

export interface ProductTableColumn<Doc = any> {
  /** Stable id; the default columns use PRODUCT_SORT_FIELDS. */
  id: string;
  /** Header label. */
  header: string;
  /** Places the head and the cells' content; default left (WCPOS v2 column-style). */
  align?: 'left' | 'center' | 'right';
  /** Draws no head label; `header` stays the head's accessible name (v2's image column). */
  hideHeader?: boolean;
  render: (doc: Doc) => ReactNode;
  /** The value the header sort orders by; omit to make the column unsortable. */
  sortValue?: (doc: Doc) => ProductSortValue;
  /** Flex weight of the column; default 1. Ignored when `width` is set. */
  flex?: number;
  /** A fixed width in px; the column never resizes. */
  width?: number;
  /** With `resizableColumns`, false draws no resize handle on this column (a thumbnail with a fixed size). Default true. */
  resizable?: boolean;
  /** Also draws this column's cell at the end of each phone row (layout "list", or "auto" under 768 px), after the price and stock, as v2's Products row ends with its open chevron. With `onSelect`, the row skips this cell because it draws its own chevron. The table draws the column as usual. Default false. */
  listTrailing?: boolean;
}

// The web keydown fields the selectable row reads.
type RowKeyEvent = { key: string; target: unknown; currentTarget: unknown; repeat: boolean; defaultPrevented: boolean; preventDefault: () => void };
/** A row's doc: an item of `items` (the table is not generic, so this is that item's type). */
type ProductTableRowDoc = ProductTableProps['items'][number];
export interface ProductTableProps extends Omit<ViewProps, 'children'> {
  items: any[];
  /** Default: trait columns with a ConnectorProvider, else none. */
  columns?: ProductTableColumn[];
  /** `'table'` (default) always draws the table. `'auto'` draws WCPOS v2's phone rows while the table is narrower than 768 px,
   * measured by its own layout and seeded by the window's width on the first frame. `'list'` always draws the rows.
   * Each row shows a 40 px thumbnail, the name with the SKU and categories under it, option lines and "N variations"
   * for products with variants, and the price over the stock badge (with the quantity when tracked). Rows read the traits
   * instead of `columns`, except columns with `listTrailing`, drawn at the row's end without `onSelect`. Rows have no header, sort or add button.
   * They are read-only, with `onSelect` for row presses. */
  layout?: 'auto' | 'table' | 'list';
  /** How phone rows (`layout="list"`, or `"auto"` under 768 px) show differing variant prices.
   * `'from'` (default) shows `from <lowest>`, `'range'` shows v2's `<lowest> – <highest>`. Table columns are unaffected. */
  listVariantPrices?: 'from' | 'range';
  /** Controlled sort when not undefined (null = no sort). */
  sort?: ProductSort | null;
  /** Initial sort when uncontrolled; default null. */
  defaultSort?: ProductSort | null;
  onSortChange?: (sort: ProductSort | null) => void;
  /** Sort rows here (default true); false leaves ordering to the app. */
  sortItems?: boolean;
  onSelect?: (doc: any) => void;
  searchSlot?: ReactNode;
  filterSlot?: ReactNode;
  /** `'top'` (default) places `filterSlot` above the table. `'belowHeader'` keeps it under the column headers even when no rows remain. It moves to the top only in list layout. The filter remounts when it moves between the two places, so keep its state controlled. */
  filterPlacement?: 'top' | 'belowHeader';
  emptyState?: ReactNode;
  showUnsellable?: boolean;
  /** Passed to the default price column's ProductPrice. */
  currencySymbol?: string;
  /** Traits to use in place of the ConnectorProvider's (e.g. Catalogue's own `traits`), for the default columns, their sort, the sellable filter, the thumbnail and the variant count. Cell components (ProductTitle, ProductSku, ProductPrice, ProductStockBadge, the thumbnail image) still read the provider. Default: the provider's. */
  traits?: ProductTraits;
  /** Lead each row with the product's thumbnail, as v2's image column: 40 px, 56 px under a coarse pointer, an
   * initial tile when there is no image. Needs a ConnectorProvider. Default false. */
  showThumbnail?: boolean;
  /** End each row with v2's add control, which calls onSelect(item) exactly as a row press does: a + labelled
   * "Add to cart", or a > labelled "Variations" for a product with more than one variant. Needs onSelect. Default false. */
  showAddButton?: boolean;
  /** v2's in-cart count: how many of the product the cart holds (e.g. from cartQuantities). In the add column
   * (showAddButton), a count above 0 shows in place of the +, labelled "In cart: N", and pressing it calls onSelect
   * as the + does; a product with variants keeps its >. Default: no count. */
  cartQuantity?: (doc: any) => number;
  /** v2's expanding variable row: whether the row's expanded block shows. Used only with onToggleExpand and
   * renderExpanded. Pass a new function when the expanded set changes (an inline arrow does). */
  isExpanded?: (doc: ProductTableRowDoc) => boolean;
  /** With renderExpanded and showThumbnail, a product with more than one variant has its thumbnail toggle its
   * expanded block: a button labelled "Show variations" with aria-expanded. A press calls this, never onSelect. */
  onToggleExpand?: (doc: ProductTableRowDoc) => void;
  /** The block drawn under an expanded row (e.g. its variant rows), indented by the thumbnail column when it shows. */
  renderExpanded?: (doc: ProductTableRowDoc) => ReactNode;
  /** v2's "{count} variations" button under the first cell's content, with a chevron and aria-expanded, on a product
   * with more than one variant. A press calls onToggleExpand, never onSelect; needs onToggleExpand and renderExpanded,
   * and makes such rows expandable without showThumbnail. Default false. */
  variationsButton?: boolean;
  /** v2's column resize: drag a header's right edge, or focus it and press the arrow keys, to set that column's width.
   * The last column without a `width` takes what is left and has no handle; fixed-width columns and the image and add columns stay fixed. Widths live in the table
   * and reset when it unmounts, as v2's do. Default false. */
  resizableColumns?: boolean;
  /** With no items, draw the header and skeleton rows instead of emptyState, as WCPOS v2's DataTableSkeleton. */
  loading?: boolean;
  className?: string;
}

/** `t` (from `useT()`) translates the headers; without it they read the bundled English catalogue. */
export function defaultProductColumns(
  traits: ProductTraits, context?: TraitContext, options?: { currencySymbol?: string; t?: TFunction },
): ProductTableColumn[] {
  const t = options?.t ?? ((key: keyof typeof en) => en[key]);
  const columns: ProductTableColumn[] = [
    { id: 'name', header: t('common.name'), flex: 3, render: (doc) => <ProductTitle doc={doc} numberOfLines={2} /> },
    { id: 'sku', header: t('common.sku'), flex: 1, render: (doc) => <ProductSku doc={doc} /> },
    { id: 'barcode', header: t('common.barcode'), flex: 1, render: (doc) => <Text>{traits.getBarcode(doc) ?? '—'}</Text> },
    { id: 'price', header: t('common.price'), flex: 1, align: 'right', render: (doc) => <ProductPrice doc={doc} currencySymbol={options?.currencySymbol} /> },
    { id: 'stock', header: t('common.stock'), flex: 1, render: (doc) => <ProductStockBadge doc={doc} showQuantity showAsOf={false} /> },
    { id: 'category', header: t('common.category'), flex: 2, render: (doc) => <Text testID="product-table-categories" numberOfLines={1}>{traits.getCategoryNames(doc).join(', ') || '—'}</Text> },
  ];
  return columns.map((column) => ({
    ...column, sortValue: (doc) => productSortValue(doc, column.id, traits, context),
  }));
}

export function useDefaultProductColumns(options?: { currencySymbol?: string }): ProductTableColumn[] {
  const t = useT();
  const traits = useProductTraits();
  const context = useTraitContext();
  const currencySymbol = options?.currencySymbol;
  return useMemo(() => defaultProductColumns(traits, context, { currencySymbol, t }), [traits, context, currencySymbol, t]);
}

export function ProductTable({
  items, traits: traitsProp, columns, sort, defaultSort = null, onSortChange, sortItems = true, onSelect,
  searchSlot, filterSlot, emptyState, showUnsellable = false, currencySymbol, showThumbnail = false,
  filterPlacement = 'top', layout = 'table', listVariantPrices,
  showAddButton = false, cartQuantity, isExpanded, onToggleExpand, renderExpanded, variationsButton = false, resizableColumns = false, loading = false, className, ...viewProps
}: ProductTableProps): JSX.Element {
  const t = useT();
  // Without a ConnectorProvider, custom columns can render without traits.
  let providerTraits: ReturnType<typeof useProductTraits> | undefined;
  try {
    providerTraits = useProductTraits();
  } catch {
    providerTraits = undefined;
  }
  const traits = traitsProp ?? providerTraits;
  const context = useTraitContext();
  const thumb = usePointer() === 'coarse' ? THUMB_COARSE : THUMB_FINE;
  const thumbnail = showThumbnail && traits !== undefined;
  const skeletonRow = Math.max(SKELETON_ROW_HEIGHT, thumbnail ? thumb + SKELETON_THUMB_PAD : 0);
  const addButton = showAddButton && onSelect !== undefined;
  const resolvedColumns = useMemo(() => columns ?? (traits
    ? defaultProductColumns(traits, context, { currencySymbol, t }) : []), [columns, traits, context, currencySymbol, t]);
  const [internalSort, setInternalSort] = useState(defaultSort);
  const [hoveredSort, setHoveredSort] = useState<string | null>(null);
  const sortIconSize = useSortIconSize();
  const rowChevronSize = useRowChevronSize();
  const flexIds = useMemo(() => resolvedColumns.filter((column) => column.width === undefined).map((column) => column.id), [resolvedColumns]);
  const columnWidths = useColumnWidths(flexIds);
  const [resizing, setResizing] = useState(false);
  const columnStyle = (column: ProductTableColumn) => column.width !== undefined ? { width: column.width }
    : resizableColumns ? columnWidths.style(column.id, column.flex ?? 1) : { flex: column.flex ?? 1 };
  const rowData = useMemo(() => [isExpanded, resizableColumns ? columnWidths.widths : null], [isExpanded, resizableColumns, columnWidths.widths]);
  const [skeletonHeight, setSkeletonHeight] = useState(0);
  const enter = usePreventedEnter();
  const activeSort = sort === undefined ? internalSort : sort;
  const visibleItems = showUnsellable || !traits ? items : items.filter((item) => traits!.isSellable(item));
  const overlaidItems = useStockOverlaid(visibleItems);
  const rows = sortItems ? sortProducts([...overlaidItems], activeSort,
    (doc, field) => resolvedColumns.find((column) => column.id === field)?.sortValue?.(doc)) : overlaidItems;
  const [width, setWidth] = useState<number>();
  const window = useWindowDimensions();
  const list = layout === 'list' || (layout === 'auto' && (width ?? window.width) < TABLE_MIN_WIDTH);
  const showList = list && rows.length > 0;
  const showSkeleton = loading && items.length === 0;
  const showTable = !list || showSkeleton;

  const changeSort = (id: string) => {
    const next: ProductSort | null = activeSort?.field !== id ? { field: id, dir: 'asc' }
      : activeSort.dir === 'asc' ? { field: id, dir: 'desc' } : null;
    if (sort === undefined) setInternalSort(next);
    onSortChange?.(next);
  };

  return (
    <VStack space="none" className={cn('flex-1', className)} {...viewProps}
      onLayout={layout === 'auto' ? (event) => {
        setWidth(event.nativeEvent.layout.width);
        viewProps.onLayout?.(event);
      } : viewProps.onLayout}>
      {draws(searchSlot) ? <View className="px-3 py-2">{searchSlot}</View> : null}
      {(filterPlacement === 'top' || !showTable) && draws(filterSlot) ? <View className="px-3 pb-2">{filterSlot}</View> : null}
      {showList ? (
        <View testID="product-table-list" className="flex-1">
          <FlatList
            data={rows}
            keyExtractor={(item, index) => String(item.id ?? index)}
            initialNumToRender={INITIAL_ROWS}
            maxToRenderPerBatch={BATCH_ROWS}
            windowSize={WINDOW_SIZE}
            renderItem={({ item, index }) => {
              const key = String(item.id ?? index);
              const image = traits ? <ProductImage doc={item} size={40} showPlaceholder className="rounded-md" /> : null;
              const sub = traits ? [
                traits.getVariantCount(item) > 1 ? undefined : traits.getSku(item),
                traits.getCategoryNames(item).join(', '),
              ].filter(Boolean).join(' · ') : '';
              return (
                <ListRow testID={'product-row-' + key}
                  onPress={onSelect ? () => onSelect(item) : undefined}
                  leading={onSelect && image ? (
                    <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                      {image}
                    </View>
                  ) : image}
                  trailing={<>
                    {traits ? <View className="items-end gap-1">
                      {/* v2's table money row: the struck regular price, small and muted, then the price (tiles/tile-words.tsx moneyRow); the wide Price column keeps "(was …)". */}
                      <ProductPrice doc={item} currencySymbol={currencySymbol} className="font-normal text-foreground"
                        wasStyle="tag"
                        {...(listVariantPrices === 'range' ? { variantPrices: listVariantPrices, rangeSeparator: PHONE_PRICE_RANGE_SEPARATOR } : {})} />
                      <ProductStockBadge doc={item} showQuantity showAsOf={false} />
                    </View> : null}
                    {onSelect ? <View className="text-muted-foreground"><ChevronRightIcon size={rowChevronSize} className="text-muted-foreground" /></View>
                      : resolvedColumns.filter((column) => column.listTrailing === true).map((column) => {
                        const cell = column.render(item);
                        return draws(cell) ? <View key={column.id} testID={'product-list-trailing-' + column.id}>{cell}</View> : null;
                      })}
                  </>}>
                  {traits ? <ProductTitle doc={item} numberOfLines={1} /> : null}
                  {sub ? <Text testID="product-list-sub" numberOfLines={1} className="text-sm text-muted-foreground">{sub}</Text> : null}
                  {traits?.hasVariants(item) ? <>
                    {(traits.getVariantOptions?.(item) ?? []).map((group) => group.values.length > 0 ? (
                      <Text key={group.id ?? group.name} testID="product-list-option" numberOfLines={1} className="text-xs text-muted-foreground">
                        {group.name + ': ' + group.values.join(', ')}
                      </Text>
                    ) : null)}
                    <Text testID="product-list-variations" className="text-sm font-medium text-muted-foreground">
                      {t('products.n_variations', { count: traits.getVariantCount(item) })}
                    </Text>
                  </> : null}
                </ListRow>
              );
            }}
          />
        </View>
      ) : showTable ? (
        <Table className={cn('flex-1', resizing && 'web:select-none')}>
          <TableHeader>
            <TableRow>
              {thumbnail ? <TableHead aria-label={t('common.image')} style={{ width: thumb + CELL_PAD_X }} className="h-11 flex-none px-3 py-0" /> : null}
              {resolvedColumns.map((column) => (
                <TableHead key={column.id} style={columnStyle(column)} testID={'product-table-head-' + column.id}
                  onLayout={resizableColumns && column.width === undefined ? columnWidths.onHeadLayout(column.id) : undefined}
                  className={cn('h-11 justify-center px-3 py-0', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align])}
                  aria-label={column.hideHeader || resizableColumns ? column.header : undefined}
                  {...(column.sortValue ? { 'aria-sort': activeSort?.field === column.id
                    ? (activeSort.dir === 'asc' ? 'ascending' : 'descending') : 'none' } : {})}>
                  {column.sortValue ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t('pos_products.sort_by_column', { column: column.header })}
                      testID={'product-table-sort-' + column.id} onPress={() => changeSort(column.id)}
                      onHoverIn={() => setHoveredSort(column.id)}
                      onHoverOut={() => setHoveredSort((current) => (current === column.id ? null : current))}
                      className={cn('flex-1 flex-row items-center gap-1 self-stretch', column.align && JUSTIFY[column.align])}>
                      <Text className="shrink" numberOfLines={1}>{column.hideHeader ? '' : column.header}</Text>
                      {/* v2 sort-icon/index.tsx:21 uses the foreground color for the active sort. */}
                      {activeSort?.field === column.id ? (
                        <View testID={'product-table-sort-' + column.id + '-' + activeSort.dir} className="text-foreground">
                          {activeSort.dir === 'asc'
                            ? <ChevronUpIcon size={sortIconSize} className="text-foreground" />
                            : <ChevronDownIcon size={sortIconSize} className="text-foreground" />}
                        </View>
                      ) : null}
                      {activeSort?.field !== column.id && hoveredSort === column.id ? (
                        <View testID={'product-table-sort-' + column.id + '-hover'} className="text-muted-foreground">
                          <ChevronUpIcon size={sortIconSize} className="text-muted-foreground" />
                        </View>
                      ) : null}
                    </Pressable>
                  ) : <Text numberOfLines={1}>{column.hideHeader ? '' : column.header}</Text>}
                  {resizableColumns && column.resizable !== false && column.width === undefined
                    && column.id !== flexIds[flexIds.length - 1] ? <ColumnResizeHandle
                    testID={'product-table-resize-' + column.id} label={t('common.resize_column', { column: column.header })}
                    range={columnWidths.range(column.id)} onResize={(width) => columnWidths.resize(column.id, width)}
                    onDragChange={setResizing} /> : null}
                </TableHead>
              ))}
              {addButton ? <TableHead aria-label={t('common.actions')} style={{ width: ACTION_WIDTH }} className="h-11 flex-none px-3 py-0" /> : null}
            </TableRow>
          </TableHeader>
          {filterPlacement === 'belowHeader' && draws(filterSlot) ? <View role="rowgroup" className="bg-muted px-3 py-1.5"><View role="row"><View role="cell">{filterSlot}</View></View></View> : null}
          {rows.length ? <TableBody className="flex-1">
            <FlatList
              data={rows}
              extraData={rowData}
              keyExtractor={(item, index) => String(item.id ?? index)}
              initialNumToRender={INITIAL_ROWS}
              maxToRenderPerBatch={BATCH_ROWS}
              windowSize={WINDOW_SIZE}
              renderItem={({ item, index }) => {
                const key = String(item.id ?? index);
                const variations = addButton && traits !== undefined && traits.getVariantCount(item) > 1;
                const count = addButton && !variations ? cartQuantity?.(item) ?? 0 : 0;
                const variantCount = traits?.getVariantCount(item) ?? 0;
                const expandable = (thumbnail || variationsButton) && onToggleExpand !== undefined && renderExpanded !== undefined && variantCount > 1;
                const expanded = expandable && (isExpanded?.(item) ?? false);
                const cells = (
                  <>
                    {thumbnail ? <TableCell style={{ width: thumb + CELL_PAD_X }} className="flex-none justify-center px-3 py-1.5">
                      {expandable ? <Pressable accessibilityRole="button" accessibilityLabel={t('pos_products.show_variations')} aria-expanded={expanded}
                        testID={'product-row-expand-' + key} onPress={(event) => { event.stopPropagation?.(); onToggleExpand!(item); }}>
                        <ProductImage doc={item} size={thumb} showPlaceholder className="rounded-md" /></Pressable> :
                      <ProductImage doc={item} size={thumb} showPlaceholder className="rounded-md" />}</TableCell> : null}
                    {resolvedColumns.map((column, cell) => (
                      <TableCell key={column.id} style={columnStyle(column)}
                        className={cn('justify-center px-3 py-1.5', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align])}>{column.render(item)}
                        {cell === 0 && expandable && variationsButton ? <Pressable accessibilityRole="button" aria-expanded={expanded}
                          testID={'product-row-variations-' + key} className="mt-0.5 self-start flex-row items-center gap-1"
                          onPress={(event) => { event.stopPropagation?.(); onToggleExpand!(item); }}>
                          <View className="text-muted-foreground">{expanded ? <ChevronDownIcon size={14} className="text-muted-foreground" /> : <ChevronRightIcon size={14} className="text-muted-foreground" />}</View>
                          <Text className="text-xs text-muted-foreground">{t('products.n_variations', { count: variantCount })}</Text>
                        </Pressable> : null}</TableCell>
                    ))}
                    {addButton ? (
                      <TableCell style={{ width: ACTION_WIDTH }} className="flex-none items-center justify-center px-0 py-1.5">
                        <IconButton testID={'product-row-add-' + key}
                          accessibilityLabel={variations ? t('common.variations') : count > 0 ? t('pos_products.in_cart_count', { count }) : t('pos_products.add_to_cart')}
                          onPress={(event) => { event.stopPropagation?.(); onSelect!(item); }}>
                          {variations || count <= 0 ? <View className="text-muted-foreground">
                            {variations ? <ChevronRightIcon size={rowChevronSize} className="text-muted-foreground" /> : <PlusIcon size={rowChevronSize} className="text-muted-foreground" />}</View> : null}
                          {!variations && cartQuantity ? <InCartBadge count={count} identity={key} testID={'product-row-in-cart-' + key} /> : null}
                          <MinTargetBand square />
                        </IconButton>
                      </TableCell>
                    ) : null}
                  </>
                );
                // With onSelect the row itself is the Pressable and stays a row: with the add column it is a pointer target only (the + is the keyboard and screen-reader way in); without it the row takes focus and Enter selects.
                // Without it, Space selects on web too (react-native-web presses only button-like targets on Space), and on native
                // the row is a button, since role row means nothing to VoiceOver or TalkBack.
                // focusable={false}: RN Pressable defaults it to true on Android, where accessible={false} alone leaves a TalkBack and hardware-keyboard stop (#2013)
                const row = onSelect ? <Pressable role={addButton || Platform.OS === 'web' ? 'row' : 'button'} testID={'product-row-' + key} {...enter.rowProps}
                  onPress={(event) => { if (enter.isPrevented(event)) return; onSelect(item); }}
                  {...(addButton ? { tabIndex: -1, accessible: false, focusable: false } as const : { tabIndex: 0, onKeyDown: Platform.OS === 'web' ? (event: RowKeyEvent) => {
                    if (event.defaultPrevented) return;
                    if (event.key !== ' ' || event.target !== event.currentTarget || event.repeat) return;
                    event.preventDefault();
                    onSelect(item);
                  } : undefined } as const) /* RN's Pressable types lack onKeyDown; react-native-web passes it to the div. */}
                  className="flex flex-row border-b border-border web:transition-colors web:hover:bg-muted/50 active:bg-accent">{cells}</Pressable>
                  : <TableRow testID={'product-row-' + key}>{cells}</TableRow>;
                return <>{row}
                  {expanded ? <View testID={'product-row-expanded-' + key} style={{ paddingLeft: thumbnail ? thumb + CELL_PAD_X : 0 }}
                    className="border-b border-border">{renderExpanded!(item)}</View> : null}
                </>;
              }}
            />
          </TableBody> : showSkeleton ? (
            // v2's DataTableSkeleton: one placeholder per cell, in the real cells' widths, so the rows that replace them line up.
            <TableBody className="flex-1 overflow-hidden" accessibilityLabel={t('pos_products.table_loading')} aria-busy
              onLayout={(event) => setSkeletonHeight(event.nativeEvent.layout.height)}>
              {Array.from({ length: skeletonCount(skeletonHeight, skeletonRow) }, (_, row) => (
                <TableRow key={row} testID="product-table-skeleton-row" className="border-b border-border" style={{ minHeight: skeletonRow }}>
                  {thumbnail ? <TableCell style={{ width: thumb + CELL_PAD_X }} className="flex-none justify-center px-3 py-1.5">
                    <Skeleton style={{ width: thumb, height: thumb }} className="flex-none rounded-md" /></TableCell> : null}
                  {resolvedColumns.map((column) => (
                    <TableCell key={column.id} style={columnStyle(column)}
                      className={cn('justify-center px-3 py-1.5', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align])}><Skeleton shape="line" className="w-3/4" /></TableCell>
                  ))}
                  {addButton ? <TableCell style={{ width: ACTION_WIDTH }} className="flex-none justify-center px-0 py-1.5" /> : null}
                </TableRow>
              ))}
            </TableBody>
          ) : draws(emptyState) ? (
            <View role="rowgroup" testID="product-table-empty" className="flex-1">
              <View role="row" className="flex-1 flex-row">
                <View role="cell" className="flex-1">{emptyState}</View>
              </View>
            </View>
          ) : null}
        </Table>
      ) : (draws(emptyState) ? emptyState : null)}
    </VStack>
  );
}
