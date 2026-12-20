import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { forwardRef, useEffect, type ElementType, type ReactNode } from 'react';
import { FlatList, Text } from 'react-native';
import { OrderTable, type OrderTableColumn, type OrderTableProps } from '../order/order-table';
import { ScaleProvider } from '../scale/scale-provider';
import { renderedClassName } from './fiber';

// react-native-web atomizes className into hashed classes, so copy it to data-class (as avatar.test.tsx does),
// keeping any dataSet the component gives (the row's data-order-row).
// jsdom's window is 0x0, a phone; a 1280x800 window (reset before each test) keeps the table on the first frame.
const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: ElementType) => forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View), useWindowDimensions: () => dimensions };
});

interface Row { id: string; reference: string; status: string; customer: string; placedAt?: string; totalMinor: number }

const items: Row[] = [
  { id: 'a', reference: '#10', status: 'completed', customer: 'Ann', placedAt: '2026-12-01T09:00:00Z', totalMinor: 1000 },
  { id: 'b', reference: '#9', status: 'pending', customer: 'Bob', placedAt: '2026-12-02T10:00:00Z', totalMinor: 900 },
  { id: 'c', reference: '#1001', status: 'refunded', customer: 'Cy', placedAt: '2026-12-01T15:00:00Z', totalMinor: 12000 },
];
const dateValue = (row: Row) => (row.placedAt ? Date.parse(row.placedAt) : undefined);
const columns = (probe?: (row: Row) => ReactNode): OrderTableColumn<Row>[] => [
  { id: 'status', header: 'Status', render: (row) => <Text>{row.status}</Text>, sortValue: (row) => row.status },
  { id: 'number', header: 'Order Number', align: 'center', render: (row) => <Text>{row.reference}</Text>, sortValue: (row) => row.reference },
  { id: 'customer', header: 'Customer', render: (row) => <Text>{row.customer}{probe?.(row)}</Text> },
  { id: 'date_created', header: 'Date Created', render: (row) => <Text>{row.placedAt ?? '—'}</Text>, sortValue: dateValue },
  { id: 'total', header: 'Total', align: 'right', width: 96, render: (row) => <Text>{String(row.totalMinor)}</Text>,
    sortValue: (row) => row.totalMinor },
];
const table = (props: Partial<OrderTableProps<Row>> = {}) => (
  <OrderTable items={items} columns={columns()} getRowId={(row) => row.id} {...props} />
);
const rowIds = () => screen.getAllByTestId(/^order-table-row-/).map((row) => row.getAttribute('data-testid')!.slice(16));
const head = (name: string) => screen.getAllByRole('columnheader').find((cell) => cell.textContent === name)!;

beforeEach(() => { dimensions.width = 1280; dimensions.height = 800; });
afterEach(() => cleanup());

describe('OrderTable', () => {
  it('(a) renders the headers and one cell per column per row', () => {
    render(table());
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent))
      .toEqual(['Status', 'Order Number', 'Customer', 'Date Created', 'Total']);
    expect(screen.getAllByRole('cell')).toHaveLength(15);
    expect(screen.getByText('Bob')).toBeDefined();
    expect(screen.getByText('12000')).toBeDefined();
  });

  it('(h11) every head, the Actions head included, is v2\'s 44 px (h-11), not h-9', () => {
    render(table({ onOpen: vi.fn() }));
    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(6);
    for (const node of headers) {
      const classes = node.getAttribute('data-class')!.split(/\s+/);
      expect(classes).toContain('h-11');
      expect(classes).not.toContain('h-9');
    }
  });

  it('(sh1) hovering an inactive head draws a muted up chevron, leaving removes it, and the active head gets none', () => {
    render(table());
    const total = screen.getByTestId('order-table-sort-total');
    act(() => { fireEvent.pointerEnter(total, { pointerType: 'mouse' }); });
    const chevron = screen.getByTestId('order-table-sort-total-hover');
    expect(chevron.style.transform).toContain('rotate(180deg)');
    expect(chevron.getAttribute('data-class')).toBe('text-muted-foreground');
    act(() => { fireEvent.pointerLeave(total, { pointerType: 'mouse' }); });
    expect(screen.queryByTestId('order-table-sort-total-hover')).toBeNull();
    act(() => { fireEvent.pointerEnter(screen.getByTestId('order-table-sort-date_created'), { pointerType: 'mouse' }); });
    expect(screen.queryByTestId('order-table-sort-date_created-hover')).toBeNull();
  });

  it('(sh2) the active chevron is text-foreground', () => {
    render(table());
    expect(screen.getByTestId('order-table-sort-date_created-desc').getAttribute('data-class')).toBe('text-foreground');
  });

  it("(sh4) the sort chevrons are v2's xs, 3.5 spacing units", () => {
    for (const [scale, width] of [[undefined, '14'], ['spacious', '17.5']] as const) {
      render(scale ? <ScaleProvider scale={scale}>{table()}</ScaleProvider> : table());
      act(() => { fireEvent.pointerEnter(screen.getByTestId('order-table-sort-total'), { pointerType: 'mouse' }); });
      expect(screen.getByTestId('order-table-sort-date_created-desc').querySelector('svg')?.getAttribute('width')).toBe(width);
      expect(screen.getByTestId('order-table-sort-total-hover').querySelector('svg')?.getAttribute('width')).toBe(width);
      cleanup();
    }
  });

  it('(sh3) each Sort by button fills its head and carries the column\'s alignment', () => {
    render(table());
    for (const id of ['status', 'number', 'date_created', 'total']) {
      const classes = renderedClassName(screen.getByTestId(`order-table-sort-${id}`))!.split(/\s+/);
      expect(classes).toContain('flex-1');
      expect(classes).toContain('self-stretch');
      if (id === 'total') expect(classes).toContain('justify-end');
      if (id === 'number') expect(classes).toContain('justify-center');
      if (id === 'status') {
        expect(classes).not.toContain('justify-end');
        expect(classes).not.toContain('justify-center');
      }
    }
  });

  it('(b) sorts by date created, newest first, by default', () => {
    render(table());
    expect(rowIds()).toEqual(['b', 'c', 'a']);
    expect(screen.getByTestId('order-table-sort-date_created-desc')).toBeDefined();
    expect(head('Date Created').getAttribute('aria-sort')).toBe('descending');
  });

  it('(c) a new column goes asc, desc, asc and never clears', () => {
    const onSortChange = vi.fn();
    render(table({ onSortChange }));
    const button = screen.getByTestId('order-table-sort-total');
    expect(button.getAttribute('aria-label')).toBe('Sort by Total');
    fireEvent.click(button);
    expect(head('Total').getAttribute('aria-sort')).toBe('ascending');
    expect(head('Date Created').getAttribute('aria-sort')).toBe('none');
    expect(screen.getByTestId('order-table-sort-total-asc')).toBeDefined();
    expect(screen.queryByTestId('order-table-sort-date_created-desc')).toBeNull();
    fireEvent.click(button);
    expect(head('Total').getAttribute('aria-sort')).toBe('descending');
    expect(screen.getByTestId('order-table-sort-total-desc')).toBeDefined();
    fireEvent.click(button);
    expect(head('Total').getAttribute('aria-sort')).toBe('ascending');
    expect(rowIds()).toEqual(['b', 'a', 'c']);
    expect(onSortChange.mock.calls).toEqual([
      [{ field: 'total', dir: 'asc' }], [{ field: 'total', dir: 'desc' }], [{ field: 'total', dir: 'asc' }],
    ]);
  });

  it('(d) draws a plain header, with no button and no aria-sort, for a column with no sortValue', () => {
    render(table());
    expect(screen.queryByTestId('order-table-sort-customer')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sort by Customer' })).toBeNull();
    expect(head('Customer').getAttribute('aria-sort')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Sort by / })).toHaveLength(4);
  });

  it('(e) a controlled sort wins, and onSortChange gets the next sort', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(table({ sort: { field: 'total', dir: 'desc' }, onSortChange }));
    expect(rowIds()).toEqual(['c', 'a', 'b']);
    fireEvent.click(screen.getByTestId('order-table-sort-total'));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: 'total', dir: 'asc' });
    expect(rowIds()).toEqual(['c', 'a', 'b']);
    expect(head('Total').getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(screen.getByTestId('order-table-sort-status'));
    expect(onSortChange).toHaveBeenLastCalledWith({ field: 'status', dir: 'asc' });
    rerender(table({ sort: { field: 'total', dir: 'asc' }, onSortChange }));
    expect(rowIds()).toEqual(['b', 'a', 'c']);
    expect(screen.getByTestId('order-table-sort-total-asc')).toBeDefined();
  });

  it('(f) sortItems={false} keeps the given order while the head shows the sort', () => {
    render(table({ sortItems: false }));
    expect(rowIds()).toEqual(['a', 'b', 'c']);
    expect(head('Date Created').getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(screen.getByTestId('order-table-sort-total'));
    expect(rowIds()).toEqual(['a', 'b', 'c']);
    expect(screen.getByTestId('order-table-sort-total-asc')).toBeDefined();
  });

  it('(g) sorts numbers naturally, totals by minor units, and a missing date last both ways', () => {
    const undated: Row = { id: 'd', reference: '#2', status: 'pending', customer: 'Di', totalMinor: 5 };
    render(table({ items: [undated, ...items] }));
    expect(rowIds()).toEqual(['b', 'c', 'a', 'd']);
    fireEvent.click(screen.getByTestId('order-table-sort-date_created'));
    expect(rowIds()).toEqual(['a', 'c', 'b', 'd']);
    fireEvent.click(screen.getByTestId('order-table-sort-number'));
    expect(rowIds()).toEqual(['d', 'b', 'a', 'c']);
    fireEvent.click(screen.getByTestId('order-table-sort-total'));
    expect(rowIds()).toEqual(['d', 'b', 'a', 'c']);
    fireEvent.click(screen.getByTestId('order-table-sort-total'));
    expect(rowIds()).toEqual(['c', 'a', 'b', 'd']);
  });

  it('(h) the Open chevron calls onOpen with its row, and is absent without onOpen', () => {
    const onOpen = vi.fn();
    const { rerender } = render(table({ onOpen }));
    const open = screen.getByTestId('order-table-open-c');
    expect(open.getAttribute('aria-label')).toBe('Open order');
    expect(screen.getAllByRole('button', { name: 'Open order' })).toHaveLength(3);
    expect(screen.getAllByRole('columnheader')).toHaveLength(6);
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledWith(items[2]);
    rerender(table());
    expect(screen.queryByRole('button', { name: 'Open order' })).toBeNull();
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
  });

  it('(i) keeps a cell mounted while onOpen and onSortChange come and go', () => {
    let mounts = 0;
    function Probe() {
      useEffect(() => { mounts += 1; }, []);
      return <Text testID="cell-probe">probe</Text>;
    }
    const probed = columns((row) => (row.id === 'a' ? <Probe /> : null));
    const view = (props: Partial<OrderTableProps<Row>>) => table({ columns: probed, ...props });
    const { rerender } = render(view({}));
    const probe = screen.getByTestId('cell-probe');
    for (const props of [{ onOpen: vi.fn() }, { onOpen: vi.fn(), onSortChange: vi.fn() }, { onSortChange: vi.fn() }, {}]) {
      rerender(view(props));
      expect(screen.getByTestId('cell-probe')).toBe(probe);
      expect(mounts).toBe(1);
    }
  });

  it('(j) shows emptyState with no items, under the header', () => {
    render(table({ items: [], emptyState: <Text>No orders</Text> }));
    expect(screen.getByText('No orders')).toBeDefined();
    expect(screen.queryAllByTestId(/^order-table-row-/)).toHaveLength(0);
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
  });

  it('(k) applies the defaultSort to the rows and header on first render', () => {
    render(table({ defaultSort: { field: 'total', dir: 'asc' } }));
    expect(rowIds()).toEqual(['b', 'a', 'c']);
    expect(head('Total').getAttribute('aria-sort')).toBe('ascending');
  });

  it('(l) renders the supplied footer', () => {
    render(table({ footer: <Text>Loading more orders</Text> }));
    expect(screen.getByText('Loading more orders')).toBeDefined();
  });

  it('(m) calls onEndReached when the list scrolls to the end', () => {
    const onEndReached = vi.fn();
    render(table({ onEndReached }));
    const list = screen.getAllByRole('rowgroup')[1].firstElementChild!;
    Object.defineProperties(list, { scrollHeight: { value: 300 }, offsetHeight: { value: 100 } });
    fireEvent.scroll(list, { target: { scrollTop: 200 } });
    expect(onEndReached).toHaveBeenCalledOnce();
  });

  it('(n) sorts an invalid date last in the default newest-first view', () => {
    const invalid = { ...items[0], id: 'invalid', placedAt: 'not a date' };
    render(table({ items: [invalid, ...items] }));
    expect(rowIds()).toEqual(['b', 'c', 'a', 'invalid']);
  });
});

describe('day headings and loading (PR2)', () => {
  // Keys by the UTC date of the row's date field; the host decides the zone.
  const dayOf = (row: Row) => (row.placedAt ? { key: row.placedAt.slice(0, 10), label: `Day ${row.placedAt.slice(0, 10)}` } : undefined);
  // The list's test ids in document order, headings as `day:<key>` and rows by id.
  const listOrder = () => screen.getAllByTestId(/^order-table-(row|day)-/).map((node) => {
    const id = node.getAttribute('data-testid')!;
    return id.startsWith('order-table-day-') ? 'day:' + id.slice(16) : id.slice(16);
  });

  it('(o) under the default date desc, heads each day before its first row, newest day first', () => {
    render(table({ dayOf }));
    expect(listOrder()).toEqual(['day:2026-12-02', 'b', 'day:2026-12-01', 'c', 'a']);
    const heading = screen.getByTestId('order-table-day-2026-12-02');
    expect(heading.getAttribute('role')).toBe('row');
    expect(within(heading).getByRole('rowheader').textContent).toBe('Day 2026-12-02');
    expect(screen.queryAllByRole('heading')).toHaveLength(0);
  });

  it('(p) after one press on Date Created (asc), heads the oldest day first', () => {
    render(table({ dayOf }));
    fireEvent.click(screen.getByTestId('order-table-sort-date_created'));
    expect(head('Date Created').getAttribute('aria-sort')).toBe('ascending');
    expect(listOrder()).toEqual(['day:2026-12-01', 'a', 'c', 'day:2026-12-02', 'b']);
  });

  it('(q) sorted by Total: no headings', () => {
    render(table({ dayOf }));
    fireEvent.click(screen.getByTestId('order-table-sort-total'));
    expect(screen.queryAllByTestId(/^order-table-day-/)).toHaveLength(0);
    expect(rowIds()).toEqual(['b', 'a', 'c']);
  });

  it('(r) without dayOf: no headings under date desc', () => {
    render(table());
    expect(screen.queryAllByTestId(/^order-table-day-/)).toHaveLength(0);
  });

  it('(s) sortItems={false} groups consecutive days in the given order, not by a seen-set', () => {
    const late: Row = { ...items[0], id: 'a2', placedAt: '2026-12-01T20:00:00Z' };
    render(table({ dayOf, sortItems: false, items: [items[0], items[1], late] }));
    expect(listOrder()).toEqual(['day:2026-12-01', 'a', 'day:2026-12-02', 'b', 'day:2026-12-01', 'a2']);
  });

  it('(t) a row with no day gets no heading, and the next defined day after it does', () => {
    const undated: Row = { id: 'u', reference: '#2', status: 'pending', customer: 'Di', totalMinor: 5 };
    const later: Row = { ...items[1], id: 'b2' };
    render(table({ dayOf, sortItems: false, items: [items[1], undated, later] }));
    expect(listOrder()).toEqual(['day:2026-12-02', 'b', 'u', 'day:2026-12-02', 'b2']);
  });

  it('(u) loading with no items shows skeleton rows and no emptyState; with items, rows and no skeleton', () => {
    const { rerender } = render(table({ items: [], loading: true, emptyState: <Text>No orders</Text> }));
    expect(screen.getAllByTestId('order-table-skeleton-row').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Loading').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('No orders')).toBeNull();
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    rerender(table({ loading: true, emptyState: <Text>No orders</Text> }));
    expect(rowIds()).toEqual(['b', 'c', 'a']);
    expect(screen.queryAllByTestId('order-table-skeleton-row')).toHaveLength(0);
    expect(screen.queryByText('No orders')).toBeNull();
  });

  it('(v) repeated days in the given order render three headings without a duplicate key warning', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(table({ dayOf, sortItems: false }));
      expect(error.mock.calls.some((args) => args.join(' ').includes('same key'))).toBe(false);
      expect(screen.getAllByTestId(/^order-table-day-/)).toHaveLength(3);
    } finally {
      error.mockRestore();
    }
  });
});

describe('OrderTable list layout', () => {
  const listRow = {
    body: (r: Row) => <Text>{'B:' + r.reference}</Text>,
    trailing: (r: Row) => <Text>{'T:' + r.totalMinor}</Text>,
  };
  const layoutAt = (width: number) => {
    const root = screen.getByTestId('order-table') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => root.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } } }));
  };

  it('(L1) opens the whole row and draws the body and trailing in the default sort order', () => {
    const onOpen = vi.fn();
    render(table({ layout: 'list', listRow, onOpen }));
    expect(screen.queryAllByRole('columnheader')).toHaveLength(0);
    expect(rowIds()).toEqual(['b', 'c', 'a']);
    for (const item of items) {
      const row = within(screen.getByTestId('order-table-row-' + item.id));
      expect(row.getByText('B:' + item.reference)).toBeDefined();
      expect(row.getByText('T:' + item.totalMinor)).toBeDefined();
    }
    expect(screen.queryByTestId('order-table-open-b')).toBeNull();
    fireEvent.click(screen.getByTestId('order-table-list-row-b'));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(items[1]);
  });

  it('(L2) keeps day headings between the rows', () => {
    const dayOf = (row: Row) => (row.placedAt ? { key: row.placedAt.slice(0, 10), label: row.placedAt.slice(0, 10) } : undefined);
    render(table({ layout: 'list', listRow, dayOf }));
    expect(screen.getAllByTestId(/^order-table-(day|row)-/).map((node) => node.dataset.testid)).toEqual([
      'order-table-day-2026-12-02', 'order-table-row-b', 'order-table-day-2026-12-01', 'order-table-row-c', 'order-table-row-a',
    ]);
  });

  it('(L3) starts with the table, switches to the list at 390 and back to the table at 1280', () => {
    render(table({ listRow }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    layoutAt(390);
    expect(screen.queryAllByRole('columnheader')).toHaveLength(0);
    expect(screen.getByText('B:#9')).toBeDefined();
    layoutAt(1280);
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    expect(screen.queryByText('B:#9')).toBeNull();
  });

  it('(L6) with a 390 window, auto draws the list on the first frame before any layout', () => {
    dimensions.width = 390;
    dimensions.height = 844;
    render(table({ listRow }));
    expect(screen.queryAllByRole('columnheader')).toHaveLength(0);
    expect(screen.getByText('B:#9')).toBeDefined();
  });

  it('(L7) after a layout at 1280, a 390 window still draws the table', () => {
    dimensions.width = 390;
    dimensions.height = 844;
    const { rerender } = render(table({ listRow }));
    expect(screen.queryAllByRole('columnheader')).toHaveLength(0);
    layoutAt(1280);
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    rerender(table({ listRow }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
    expect(screen.queryByText('B:#9')).toBeNull();
  });

  it('(L4) always draws the table without listRow', () => {
    render(table({ layout: 'list' }));
    layoutAt(390);
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
  });

  it('(L5) ArrowDown then Enter opens the first drawn order', () => {
    const press = (key: string, target: Element = screen.getByTestId('order-table-keyboard')) => fireEvent.keyDown(target, { key });
    const onOpen = vi.fn();
    render(table({ layout: 'list', listRow, onOpen }));
    press('ArrowDown');
    expect(document.activeElement).toBe(screen.getByTestId('order-table-row-b'));
    expect(press('Enter', document.activeElement!)).toBe(false);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(items[1]);
  });

  it('(L6) loads with one full-width skeleton line per row', () => {
    render(table({ layout: 'list', listRow, items: [], loading: true }));
    for (const row of screen.getAllByTestId('order-table-skeleton-row')) {
      const lines = row.querySelectorAll('[aria-busy="true"]');
      expect(lines).toHaveLength(1);
      expect(lines[0].getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['h-5', 'w-full']));
    }
  });

  it('(L7) names each row by its content, not a fixed Open order', () => {
    render(table({ layout: 'list', listRow, onOpen: vi.fn() }));
    expect(screen.queryAllByRole('button', { name: 'Open order' })).toHaveLength(0);
    for (const item of items) {
      const row = screen.getByTestId('order-table-list-row-' + item.id);
      expect(row.hasAttribute('aria-label')).toBe(false);
      expect(screen.getByRole('button', { name: (name) => name.split(' ').includes('B:' + item.reference) })).toBe(row);
    }
  });

  it('(L8) without onOpen a list row is no button and draws no chevron', () => {
    render(table({ layout: 'list', listRow }));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    for (const item of items) {
      expect(screen.getByTestId('order-table-list-row-' + item.id).querySelector('svg')).toBeNull();
    }
  });

  it("(L9) row chevrons 4.5 spacing units (18 Regular, 22.5 Spacious), table open caret 4 units (16, 20) as v2's IconButton sm", () => {
    for (const [scale, rowWidth, caretWidth] of [[undefined, '18', '16'], ['spacious', '22.5', '20']] as const) {
      const list = table({ layout: 'list', listRow, onOpen: vi.fn() });
      render(scale ? <ScaleProvider scale={scale}>{list}</ScaleProvider> : list);
      const icons = screen.getByTestId('order-table-list-row-b').querySelectorAll('svg');
      expect(icons[icons.length - 1].getAttribute('width')).toBe(rowWidth);
      cleanup();
      const grid = table({ layout: 'table', onOpen: vi.fn() });
      render(scale ? <ScaleProvider scale={scale}>{grid}</ScaleProvider> : grid);
      expect(screen.getByTestId('order-table-open-b').querySelector('svg')?.getAttribute('width')).toBe(caretWidth);
      cleanup();
    }
  });
});

describe('row keyboard (web)', () => {
  const dayOf = (row: Row) => (row.placedAt ? { key: row.placedAt.slice(0, 10), label: row.placedAt.slice(0, 10) } : undefined);
  const row = (id: string) => screen.getByTestId(`order-table-row-${id}`);
  const press = (key: string, target: Element = screen.getByTestId('order-table-keyboard')) => fireEvent.keyDown(target, { key });
  const ringed = (id: string) => (row(id).getAttribute('data-class') ?? '').includes('web:outline-primary');

  it('(k1) ↓ ↓ ↑ moves focus through the order rows in drawn order, clamped at the top', () => {
    render(table({ onOpen: vi.fn() }));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('c'));
    press('ArrowUp');
    expect(document.activeElement).toBe(row('b'));
    press('ArrowUp');
    expect(document.activeElement).toBe(row('b'));
    expect(row('b').getAttribute('tabindex')).toBe('0');
    expect(row('c').getAttribute('tabindex')).toBe('-1');
  });

  it('(k2) under day headings, ↓ from the first row goes to the second order row, never a heading', () => {
    render(table({ onOpen: vi.fn(), dayOf }));
    expect(screen.getAllByTestId(/^order-table-day-/)).toHaveLength(2);
    press('ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('c'));
  });

  it('(k3) ↓ then Enter opens the first drawn row once', () => {
    const onOpen = vi.fn();
    render(table({ onOpen }));
    press('ArrowDown');
    expect(press('Enter', document.activeElement!)).toBe(false);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(items[1]);
  });

  it('(k4) Enter on a control inside a row is left to that control', () => {
    const onOpen = vi.fn();
    render(table({ onOpen, columns: columns((r) => <Text role="button" testID={`chip-${r.id}`}>chip</Text>) }));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    press('Enter', screen.getByTestId('chip-b'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('(k5) the ring shows after a key move, not after a click focus', () => {
    render(table({ onOpen: vi.fn() }));
    press('ArrowDown');
    expect(ringed('b')).toBe(true);
    act(() => (row('a') as HTMLElement).focus());
    expect(document.activeElement).toBe(row('a'));
    expect(row('a').getAttribute('tabindex')).toBe('0');
    expect(ringed('a')).toBe(false);
    expect(ringed('b')).toBe(false);
  });

  it('(k6) without onOpen: no tabindex in the body, and ↓ does nothing', () => {
    render(table());
    const body = screen.getByTestId('order-table-keyboard');
    expect(body.hasAttribute('tabindex')).toBe(false);
    expect(body.querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(press('ArrowDown')).toBe(true);
    expect(document.activeElement).toBe(document.body);
  });

  it('(k7) a clamped arrow leaves focus on the next clicked row without a ring', () => {
    const onOpen = vi.fn();
    render(table({ onOpen }));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    expect(press('ArrowUp')).toBe(false);
    expect(document.activeElement).toBe(row('b'));
    act(() => row('a').focus());
    expect(document.activeElement).toBe(row('a'));
    expect(ringed('a')).toBe(false);
    press('Enter', document.activeElement!);
    expect(onOpen).toHaveBeenCalledWith(items[0]);
  });

  it('(k8) Enter opens the focused order after a newer order shifts its index', () => {
    const onOpen = vi.fn();
    const { rerender } = render(table({ onOpen }));
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(row('c'));
    const newer = { ...items[0], id: 'd', placedAt: '2026-12-03T09:00:00Z' };
    rerender(table({ onOpen, items: [...items, newer] }));
    expect(rowIds()).toEqual(['d', 'b', 'c', 'a']);
    press('Enter', document.activeElement!);
    expect(onOpen).toHaveBeenCalledWith(items[2]);
  });

  it('(k9) scrolls to the data index of the second order, counting day headings', () => {
    const scroll = vi.spyOn(FlatList.prototype, 'scrollToIndex');
    try {
      render(table({ onOpen: vi.fn(), dayOf }));
      press('ArrowDown');
      press('ArrowDown');
      // List data: Dec 2 heading, b, Dec 1 heading, c, a.
      expect(scroll).toHaveBeenLastCalledWith({ index: 3, viewPosition: 0.5, animated: false });
    } finally {
      scroll.mockRestore();
    }
  });

  it('(k10) a checkbox inside a row keeps its Enter and arrow keys', () => {
    const onOpen = vi.fn();
    render(table({ onOpen, columns: columns((item) => <Text role="checkbox" testID={`check-${item.id}`}>check</Text>) }));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    const checkbox = screen.getByTestId('check-b');
    expect(press('Enter', checkbox)).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
    expect(press('ArrowDown', checkbox)).toBe(true);
    expect(document.activeElement).toBe(row('b'));
  });
});
