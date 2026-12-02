import { useState, type JSX, type ReactNode } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { sortProducts } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, Text, Button, ChevronDownIcon, ChevronRightIcon } from '../ui';

// v2's orders actions column (initial-settings `actions` width 56): a 40 px icon button centred with 8 px either side.
const OPEN_WIDTH = 56;
// v2 orders/index.tsx:89-92: the orders screen opens sorted by date created, newest first.
const DEFAULT_SORT: OrderTableSort = { field: 'date_created', dir: 'desc' };
// v2's data table loads the next page when the list is within a tenth of its length of the end.
const END_THRESHOLD = 0.1;

// Place column content horizontally inside column-direction Views.
const ALIGN = { left: 'items-start', center: 'items-center', right: 'items-end' } as const;

export interface OrderTableColumn<Row> {
  /** Stable id; the sort's `field` names a column by it. */
  id: string;
  /** Header label, and the sort button's "Sort by {header}" name. */
  header: string;
  /** Places the head and the cells' content; default left. Right-aligned cells use tabular numbers. */
  align?: 'left' | 'center' | 'right';
  /** Flex weight of the column; default 1. Ignored when `width` is set. */
  flex?: number;
  /** A fixed width in px. */
  width?: number;
  render(row: Row): ReactNode;
  /** Omit to make the column unsortable (v2 disableSort). */
  sortValue?(row: Row): string | number | undefined;
}

/** v2's orders sort: always one field and a direction; the header never clears it. */
export type OrderTableSort = { field: string; dir: 'asc' | 'desc' };

export interface OrderTableProps<Row> {
  items: readonly Row[];
  columns: OrderTableColumn<Row>[];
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
  testID?: string;
}

const columnStyle = (column: { flex?: number; width?: number }) =>
  column.width !== undefined ? { width: column.width } : { flex: column.flex ?? 1 };

/** WCPOS v2's orders table: a header that toggles each sortable column asc ↔ desc, rows from host columns, and an
 * optional trailing "Open order" chevron. Presentational: rows are any host type and every cell comes from `columns`. */
export function OrderTable<Row>({
  items, columns, getRowId, sort, defaultSort = DEFAULT_SORT, onSortChange, sortItems = true, onOpen,
  onEndReached, footer, emptyState, testID = 'order-table',
}: OrderTableProps<Row>): JSX.Element {
  const [internalSort, setInternalSort] = useState(defaultSort);
  const activeSort = sort ?? internalSort;
  const rows = sortItems ? sortProducts([...items], activeSort,
    (row, field) => columns.find((column) => column.id === field)?.sortValue?.(row)) : items;

  // v2 data-table/header.tsx:47-52: the active column flips, another column starts ascending, and nothing clears.
  const changeSort = (id: string) => {
    const next: OrderTableSort = activeSort.field === id
      ? { field: id, dir: activeSort.dir === 'asc' ? 'desc' : 'asc' } : { field: id, dir: 'asc' };
    if (sort === undefined) setInternalSort(next);
    onSortChange?.(next);
  };

  return (
    <Table className="flex-1" testID={testID}>
      <TableHeader>
        <TableRow>
          {columns.map((column) => {
            const active = column.sortValue !== undefined && activeSort.field === column.id;
            return (
              <TableHead key={column.id} style={columnStyle(column)}
                className={cn('h-9 justify-center px-3 py-0', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align])}
                {...(column.sortValue ? { 'aria-sort': active
                  ? (activeSort.dir === 'asc' ? 'ascending' : 'descending') : 'none' } : {})}>
                {column.sortValue ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={'Sort by ' + column.header}
                    testID={`${testID}-sort-${column.id}`} onPress={() => changeSort(column.id)}
                    className="flex-row items-center gap-1">
                    <Text numberOfLines={1}>{column.header}</Text>
                    {active ? (
                      <View testID={`${testID}-sort-${column.id}-${activeSort.dir}`} className="text-muted-foreground"
                        style={activeSort.dir === 'asc' ? { transform: [{ rotate: '180deg' }] } : undefined}>
                        <ChevronDownIcon size={14} />
                      </View>
                    ) : null}
                  </Pressable>
                ) : <Text numberOfLines={1}>{column.header}</Text>}
              </TableHead>
            );
          })}
          {onOpen ? <TableHead aria-label="Actions" style={{ width: OPEN_WIDTH }} className="h-9 flex-none px-3 py-0" /> : null}
        </TableRow>
      </TableHeader>
      <TableBody className="flex-1">
        <FlatList
          data={rows}
          keyExtractor={getRowId}
          onEndReached={onEndReached}
          onEndReachedThreshold={END_THRESHOLD}
          ListFooterComponent={footer ? <View>{footer}</View> : null}
          ListEmptyComponent={emptyState ? <View>{emptyState}</View> : null}
          renderItem={({ item }) => {
            const id = getRowId(item);
            return (
              <TableRow testID={`${testID}-row-${id}`}>
                {columns.map((column) => (
                  <TableCell key={column.id} style={columnStyle(column)}
                    className={cn('justify-center px-3 py-1.5', column.width !== undefined && 'flex-none', column.align && ALIGN[column.align],
                      column.align === 'right' && 'tabular-nums')}>
                    {column.render(item)}
                  </TableCell>
                ))}
                {onOpen ? (
                  <TableCell style={{ width: OPEN_WIDTH }} className="flex-none items-center justify-center px-0 py-1.5">
                    <Button variant="ghost" size="icon" accessibilityLabel="Open order" testID={`${testID}-open-${id}`}
                      onPress={() => onOpen(item)}>
                      <View className="text-muted-foreground"><ChevronRightIcon size={18} /></View>
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            );
          }}
        />
      </TableBody>
    </Table>
  );
}
