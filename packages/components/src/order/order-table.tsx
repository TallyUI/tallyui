import { useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { FlatList, Pressable, View, useWindowDimensions } from 'react-native';
import { sortProducts } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { ColumnResizeHandle, useColumnWidths } from '../lib/column-resize';
import { draws } from '../lib/draws';
import { useT } from '../i18n';
import { useRowChevronSize, useSortIconSize, useTableCaretSize } from '../scale/sort-icon-size';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, Text, Button, ChevronDownIcon, ChevronRightIcon, Skeleton,
  skeletonCount } from '../ui';
import { ListRow } from '../ui/list-row';
import { useRowKeyboard } from './use-row-keyboard';

// CustomersList's TABLE_MIN_WIDTH (Tailwind md) keeps a wide touch till in table mode. v2 switches on the pointer instead.
const LIST_MAX_WIDTH = 768;
// v2's orders actions column (initial-settings `actions` width 56): a 40 px icon button centred with 8 px either side.
const OPEN_WIDTH = 56;
// v2 orders/index.tsx:89-92: the orders screen opens sorted by date created, newest first.
const DEFAULT_SORT: OrderTableSort = { field: 'date_created', dir: 'desc' };
// v2's data table loads the next page when the list is within a tenth of its length of the end.
const END_THRESHOLD = 0.1;
// v2 day-heading.tsx: a 28 px band (h-band), not a row: at row height it read as an empty order.
const DAY_HEADING_HEIGHT = 28;
// Matches ProductTable's skeleton row: v2's DataTableSkeleton figure (48).
const SKELETON_ROW_HEIGHT = 48;

// Place column content horizontally inside column-direction Views.
const ALIGN = { left: 'items-start', center: 'items-center', right: 'items-end' } as const;
// The stretched button carries the head's alignment (v2 header.tsx:37-48).
const JUSTIFY = { left: 'justify-start', center: 'justify-center', right: 'justify-end' } as const;

/** A day heading in the list data; a class so `instanceof` tells it from any host row. */
class DayItem { constructor(readonly key: string, readonly label: string, readonly rowId: string) {} }

export interface OrderTableColumn<Row> {
  /** Stable id; the sort's `field` names a column by it. */
  id: string;
  /** Header label, and the sort button's "Sort by {header}" name. */
  header: string;
  /** Draws no head text; `header` stays the head's accessible name (v2 hideLabel: the created_via glyph column). */
  hideHeader?: boolean;
  /** Places the head and the cells' content; default left. Right-aligned cells use tabular numbers. */
  align?: 'left' | 'center' | 'right';
  /** Flex weight of the column; default 1. Ignored when `width` is set. */
  flex?: number;
  /** A fixed width in px. */
  width?: number;
  /** With `resizableColumns`, false draws no resize handle on this column. Default true; a fixed `width` never resizes. */
  resizable?: boolean;
  render(row: Row): ReactNode;
  /** Omit to make the column unsortable (v2 disableSort). */
  sortValue?(row: Row): string | number | undefined;
}

/** v2's orders sort: always one field and a direction; the header never clears it. */
export type OrderTableSort = { field: string; dir: 'asc' | 'desc' };

export interface OrderTableProps<Row> {
  items: readonly Row[];
  columns: OrderTableColumn<Row>[];
  /** v2's coarse orders row (orders/row.tsx): the body lines and what goes before the chevron. With it, `layout` can draw a list. */
  listRow?: { body(row: Row): ReactNode; trailing?(row: Row): ReactNode };
  /** `'auto'` (default) draws the list when `listRow` is set and the table is under 768 wide, else the table; `'table'` and
   * `'list'` force one. Without `listRow` the table is always drawn. Before the first layout, `'auto'` goes by the window's width. */
  layout?: 'auto' | 'table' | 'list';
  getRowId(row: Row): string;
  /** Controlled when defined. */
  sort?: OrderTableSort;
  /** Default { field: 'date_created', dir: 'desc' } (v2 orders/index.tsx:89-92). */
  defaultSort?: OrderTableSort;
  onSortChange?(sort: OrderTableSort): void;
  /** Default true. false = items are already in the host's (server) order; the head still shows the sort. */
  sortItems?: boolean;
  /** Draws a trailing 56 px "Open order" chevron button per row. */
  onOpen?(row: Row): void;
  onEndReached?(): void;
  footer?: ReactNode;
  emptyState?: ReactNode;
  /** The row's day, keyed and labelled by the host (which decides the time zone; the table never handles one). Under a
   * sort by `dayColumn`, in either direction, a heading goes before each row whose defined day differs from the previous row's. */
  dayOf?(row: Row): { key: string; label: string } | undefined;
  /** The column whose sort shows day headings; default 'date_created'. */
  dayColumn?: string;
  /** With no items, draw skeleton rows instead of the list and emptyState. */
  loading?: boolean;
  /** v2's column resize: drag a header's right edge, or focus it and press the arrow keys, to set that column's width.
   * The last flexible column takes what is left and has no handle; fixed-width columns and the Open column stay fixed.
   * Widths live in the table and reset when it unmounts, as v2's do. Default false. */
  resizableColumns?: boolean;
  testID?: string;
}

const columnStyle = (column: { flex?: number; width?: number }) =>
  column.width !== undefined ? { width: column.width } : { flex: column.flex ?? 1 };

/** WCPOS v2's orders table: a header that toggles each sortable column asc ↔ desc, rows from host columns, and an
 * optional trailing "Open order" chevron. Presentational: rows are any host type and every cell comes from `columns`. */
export function OrderTable<Row>({
  listRow, layout = 'auto',
  items, columns, getRowId, sort, defaultSort = DEFAULT_SORT, onSortChange, sortItems = true, onOpen,
  onEndReached, footer, emptyState, dayOf, dayColumn = 'date_created', loading, resizableColumns = false, testID = 'order-table',
}: OrderTableProps<Row>): JSX.Element {
  const t = useT();
  const [width, setWidth] = useState<number>();
  // The window seeds the first frame; once onLayout reports, the table's own width decides.
  const window = useWindowDimensions();
  const measured = width ?? window.width;
  const list = listRow !== undefined && (layout === 'list' || (layout === 'auto' && measured < LIST_MAX_WIDTH));
  // Only flexible columns resize; the last of them takes what is left.
  const flexIds = useMemo(() => columns.filter((column) => column.width === undefined).map((column) => column.id), [columns]);
  const columnWidths = useColumnWidths(flexIds);
  const [resizing, setResizing] = useState(false);
  const styleOf = (column: OrderTableColumn<Row>) => resizableColumns && column.width === undefined
    ? columnWidths.style(column.id, column.flex ?? 1) : columnStyle(column);
  const [internalSort, setInternalSort] = useState(defaultSort);
  const [hoveredSort, setHoveredSort] = useState<string | null>(null);
  const sortIconSize = useSortIconSize();
  const rowChevronSize = useRowChevronSize();
  const tableCaretSize = useTableCaretSize();
  const [skeletonHeight, setSkeletonHeight] = useState(0);
  const activeSort = sort ?? internalSort;
  const rows = sortItems ? sortProducts([...items], activeSort,
    (row, field) => columns.find((column) => column.id === field)?.sortValue?.(row)) : items;
  // v2 day-heading.tsx groupOrders: a heading when the day is defined and differs from the previous row's day.
  let data: readonly (Row | DayItem)[] = rows;
  if (dayOf && activeSort.field === dayColumn) {
    const grouped: (Row | DayItem)[] = [];
    let previous: string | undefined;
    for (const row of rows) {
      const day = dayOf(row);
      if (day && day.key !== previous) grouped.push(new DayItem(day.key, day.label, getRowId(row)));
      grouped.push(row);
      previous = day?.key;
    }
    data = grouped;
  }
  // The keyboard moves through the order rows in drawn order; day headings are never in it (v2 KeyboardRow).
  const ids = rows.map(getRowId);
  const listRef = useRef<FlatList<Row | DayItem>>(null);
  const keyboard = useRowKeyboard(ids, (id) => {
    const row = rows.find((candidate) => getRowId(candidate) === id);
    if (row !== undefined) onOpen?.(row);
  }, (id) => {
    const itemIndex = data.findIndex((item) => !(item instanceof DayItem) && getRowId(item) === id);
    if (itemIndex >= 0) listRef.current?.scrollToIndex({ index: itemIndex, viewPosition: 0.5, animated: false });
  });
  // Without onOpen there is nothing to open, so no keyboard: no tabIndex, no key handler, no ring.
  const keys = onOpen && keyboard.onKeyDown ? keyboard : undefined;
  const hasKeys = keys !== undefined;
  const focusId = keys?.focusId, ring = keys?.ring;
  // The rows redraw on a keyboard move and on a resize.
  const rowData = useMemo(() => [hasKeys ? { focusId, ring } : undefined, resizableColumns ? columnWidths.widths : null], [hasKeys, focusId, ring, resizableColumns, columnWidths.widths]);

  // v2 data-table/header.tsx:47-52: the active column flips, another column starts ascending, and nothing clears.
  const changeSort = (id: string) => {
    const next: OrderTableSort = activeSort.field === id
      ? { field: id, dir: activeSort.dir === 'asc' ? 'desc' : 'asc' } : { field: id, dir: 'asc' };
    if (sort === undefined) setInternalSort(next);
    onSortChange?.(next);
  };

  return (
    <Table className={cn('flex-1', resizing && 'web:select-none')} testID={testID} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {list ? null : <TableHeader>
        <TableRow>
          {columns.map((column) => {
            const active = column.sortValue !== undefined && activeSort.field === column.id;
            return (
              <TableHead key={column.id} style={styleOf(column)} testID={`${testID}-head-${column.id}`}
                onLayout={resizableColumns ? columnWidths.onHeadLayout(column.id) : undefined}
                aria-label={column.hideHeader || resizableColumns ? column.header : undefined}
                className={cn('h-11 justify-center px-3 py-0', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align])}
                {...(column.sortValue ? { 'aria-sort': active
                  ? (activeSort.dir === 'asc' ? 'ascending' : 'descending') : 'none' } : {})}>
                {column.sortValue ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={t('order_table.sort_by', { column: column.header })}
                    testID={`${testID}-sort-${column.id}`} onPress={() => changeSort(column.id)}
                    onHoverIn={() => setHoveredSort(column.id)}
                    onHoverOut={() => setHoveredSort((current) => (current === column.id ? null : current))}
                    className={cn('flex-1 flex-row items-center gap-1 self-stretch', column.align && JUSTIFY[column.align])}>
                    <Text numberOfLines={1}>{column.hideHeader ? '' : column.header}</Text>
                    {/* v2 sort-icon/index.tsx:21 uses the foreground color for the active sort. */}
                    {active ? (
                      <View testID={`${testID}-sort-${column.id}-${activeSort.dir}`} className="text-foreground"
                        style={activeSort.dir === 'asc' ? { transform: [{ rotate: '180deg' }] } : undefined}>
                        <ChevronDownIcon size={sortIconSize} className="text-foreground" />
                      </View>
                    ) : null}
                    {!active && hoveredSort === column.id ? (
                      <View testID={`${testID}-sort-${column.id}-hover`} className="text-muted-foreground"
                        style={{ transform: [{ rotate: '180deg' }] }}>
                        <ChevronDownIcon size={sortIconSize} className="text-muted-foreground" />
                      </View>
                    ) : null}
                  </Pressable>
                ) : <Text numberOfLines={1}>{column.hideHeader ? '' : column.header}</Text>}
                {resizableColumns && column.resizable !== false && column.width === undefined
                  && column.id !== flexIds[flexIds.length - 1] ? <ColumnResizeHandle
                    testID={`${testID}-resize-${column.id}`} label={t('common.resize_column', { column: column.header })}
                    range={columnWidths.range(column.id)} onResize={(width) => columnWidths.resize(column.id, width)}
                    onDragChange={setResizing} /> : null}
              </TableHead>
            );
          })}
          {onOpen ? <TableHead aria-label={t('common.actions')} style={{ width: OPEN_WIDTH }} className="h-11 flex-none px-3 py-0" /> : null}
        </TableRow>
      </TableHeader>}
      {loading && items.length === 0 ? (
        <TableBody className="flex-1 overflow-hidden" accessibilityLabel={t('order_table.loading')} aria-busy
          onLayout={(event) => setSkeletonHeight(event.nativeEvent.layout.height)}>
          {Array.from({ length: skeletonCount(skeletonHeight, SKELETON_ROW_HEIGHT) }, (_, row) => (
            <TableRow key={row} testID={`${testID}-skeleton-row`} style={{ minHeight: SKELETON_ROW_HEIGHT }}>
              {list ? <Skeleton shape="line" className="w-full self-center" /> : columns.map((column) => (
                <TableCell key={column.id} style={styleOf(column)}
                  className={cn('justify-center px-3 py-1.5', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align])}>
                  <Skeleton shape="line" className="w-3/4" />
                </TableCell>
              ))}
              {!list && onOpen ? <TableCell style={{ width: OPEN_WIDTH }} className="flex-none px-0 py-1.5" /> : null}
            </TableRow>
          ))}
        </TableBody>
      ) : <TableBody className="flex-1" testID={`${testID}-keyboard`} tabIndex={keys ? 0 : undefined}
        {...{ onKeyDown: keys?.onKeyDown } /* RN's View types lack onKeyDown; react-native-web passes it to the div. */}>
        <FlatList
          ref={listRef}
          data={data}
          extraData={rowData}
          // A row not yet measured cannot be scrolled to; it takes focus when it mounts.
          onScrollToIndexFailed={() => {}}
          keyExtractor={(item) => (item instanceof DayItem ? `day-${item.key}-${item.rowId}` : getRowId(item))}
          onEndReached={onEndReached}
          onEndReachedThreshold={END_THRESHOLD}
          ListFooterComponent={draws(footer) ? <View>{footer}</View> : null}
          ListEmptyComponent={draws(emptyState) ? <View>{emptyState}</View> : null}
          renderItem={({ item }) => {
            if (item instanceof DayItem) return (
              <View testID={`${testID}-day-${item.key}`} role="row" style={{ height: DAY_HEADING_HEIGHT }}
                className="justify-center border-b border-border bg-background px-3">
                <Text role="rowheader" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{item.label}</Text>
              </View>
            );
            const id = getRowId(item);
            const focused = keys !== undefined && keys.focusId === id;
            const RowWrapper = list ? View : TableRow;
            return (
              <RowWrapper testID={`${testID}-row-${id}`} {...(keys ? {
                dataSet: { orderRow: id }, tabIndex: focused ? 0 : -1, onFocus: () => keys.focusFrom(id),
                ref: (node: View | null) => keys.focusRow(id, node),
                // The ring marks keyboard focus only: a click focuses the row too. Uniwind has no `focus-visible:`, so the hook decides.
                className: cn(focused && keys.ring && 'web:outline-2 web:outline-primary web:-outline-offset-2'),
              } : {})}>
                {list ? (
                  <ListRow testID={`${testID}-list-row-${id}`} bodyClassName="gap-1" onPress={onOpen ? () => onOpen(item) : undefined}
                    trailing={<>{listRow.trailing?.(item)}{onOpen ? (
                      <View className="text-muted-foreground"><ChevronRightIcon size={rowChevronSize} className="text-muted-foreground" /></View>
                    ) : null}</>}>
                    {listRow.body(item)}
                  </ListRow>
                ) : columns.map((column) => (
                  <TableCell key={column.id} style={styleOf(column)}
                    className={cn('justify-center px-3 py-1.5', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align],
                      column.align === 'right' && 'tabular-nums')}>
                    {column.render(item)}
                  </TableCell>
                ))}
                {!list && onOpen ? (
                  <TableCell style={{ width: OPEN_WIDTH }} className="flex-none items-center justify-center px-0 py-1.5">
                    <Button variant="ghost" size="icon" accessibilityLabel={t('order_table.open_order')} testID={`${testID}-open-${id}`}
                      onPress={() => onOpen(item)}>
                      <View className="text-muted-foreground"><ChevronRightIcon size={tableCaretSize} className="text-muted-foreground" /></View>
                    </Button>
                  </TableCell>
                ) : null}
              </RowWrapper>
            );
          }}
        />
      </TableBody>}
    </Table>
  );
}
