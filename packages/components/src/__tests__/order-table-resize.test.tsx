import { forwardRef, type ElementType } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PanResponder, Text, type AccessibilityActionEvent, type GestureResponderEvent,
  type PanResponderCallbacks, type PanResponderGestureState } from 'react-native';
import { OrderTable, type OrderTableColumn, type OrderTableProps } from '../order/order-table';

// As order-table.test.tsx: forward the ref, which the keyboard rows need, and copy className to data-class.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: ElementType) => forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className ?? '' }} />);
  return { ...rn, View: withClass(rn.View) };
});

type Row = { id: string };
const items: Row[] = [{ id: 'r1' }, { id: 'r2' }];
const renderRow = (row: Row) => <Text>{row.id}</Text>;
const columns: OrderTableColumn<Row>[] = [
  { id: 'a', header: 'Alpha', flex: 2, sortValue: (row) => row.id, render: renderRow },
  { id: 'b', header: 'Beta', render: renderRow }, { id: 'c', header: 'Gamma', render: renderRow },
];
const table = (props: Partial<OrderTableProps<Row>> = {}) => render(<OrderTable items={items} columns={columns}
  getRowId={(row) => row.id} onOpen={() => {}} resizableColumns {...props} />);
const head = (id: string) => screen.getByTestId('order-table-head-' + id);
const handle = () => screen.getByTestId('order-table-resize-a');
const press = (key: string) => !fireEvent.keyDown(handle(), { key });
function layout() {
  act(() => {
    for (const [id, width] of Object.entries({ a: 200, b: 100, c: 300 })) {
      const node = head(id) as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      node.__reactLayoutHandler({ nativeEvent: { layout: { width } } });
    }
  });
}
const configs: PanResponderCallbacks[] = [];
const event = {} as GestureResponderEvent;
const gesture = (dx: number) => ({ dx }) as PanResponderGestureState;
const grant = () => act(() => configs[0].onPanResponderGrant!(event, gesture(0)));
const move = (dx: number) => act(() => configs[0].onPanResponderMove!(event, gesture(dx)));
const release = (dx: number) => act(() => configs[0].onPanResponderRelease!(event, gesture(dx)));
const drag = (dx: number) => { grant(); move(dx); release(dx); };
const cellsOf = (id: string) => screen.getAllByText(id).map((node) => node.closest<HTMLElement>('[role="cell"]')!);

function accessibilityAction(node: HTMLElement) {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { memoizedProps: { onAccessibilityAction?: (event: AccessibilityActionEvent) => void };
    return?: Fiber; alternate?: Fiber; stateNode: { current: Fiber } };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  let root = fiber;
  while (root.return) root = root.return;
  if (root !== root.stateNode.current) fiber = fiber.alternate!;
  while (!fiber.memoizedProps.onAccessibilityAction) fiber = fiber.return!;
  return fiber.memoizedProps.onAccessibilityAction;
}

beforeEach(() => {
  configs.length = 0;
  const real = PanResponder.create.bind(PanResponder);
  vi.spyOn(PanResponder, 'create').mockImplementation((config) => { configs.push(config); return real(config); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('O1: without resizableColumns there are no handles and the heads keep flex', () => {
  table({ resizableColumns: undefined });
  expect(screen.queryAllByTestId(/^order-table-resize-/)).toHaveLength(0);
  expect(head('a').style.flexGrow).toBe('2');
  expect(head('b').style.flexGrow).toBe('1');
  for (const node of [...screen.getAllByRole('columnheader').slice(0, 3), ...cellsOf('r1')]) expect(node.style.width).toBe('');
});

it('O2: every flexible head but the last has a named separator; the Actions head has none', () => {
  table();
  expect(screen.getAllByRole('separator')).toEqual([handle(), screen.getByTestId('order-table-resize-b')]);
  expect(screen.getByRole('separator', { name: 'Resize Alpha column' })).toBe(handle());
  expect(screen.getByRole('separator', { name: 'Resize Beta column' })).toBe(screen.getByTestId('order-table-resize-b'));
  expect(screen.queryByTestId('order-table-resize-c')).toBeNull();
  const actions = screen.getByRole('columnheader', { name: 'Actions' });
  expect(within(actions).queryByRole('separator')).toBeNull();
  expect(actions.style.width).toBe('56px');
});

it('O3: the handle waits for layout before exposing its range or consuming keys', () => {
  table();
  expect(handle().getAttribute('aria-valuenow')).toBeNull();
  expect(press('ArrowRight')).toBe(false);
  expect(head('a').style.width).toBe('');
  layout();
  expect(handle().getAttribute('aria-valuenow')).toBe('200');
  expect(handle().getAttribute('aria-valuemin')).toBe('64');
  expect(handle().getAttribute('aria-valuemax')).toBe('436');
});

it('O4: a drag fixes the head and every row cell of the column; the last flexible column keeps its flex', () => {
  table(); layout(); drag(40);
  for (const node of [head('a'), ...cellsOf('r1').slice(0, 1), ...cellsOf('r2').slice(0, 1)]) {
    expect(node.style.width).toBe('240px');
    expect(node.style.flexGrow).toBe('0');
  }
  expect(head('c').style.width).toBe('');
  expect(head('c').style.flexGrow).toBe('1');
  expect(cellsOf('r1')[2].style.width).toBe('');
});

it('O5: arrow keys resize by 16 px and leave other keys alone', () => {
  table(); layout();
  expect(press('ArrowRight')).toBe(true);
  expect(head('a').style.width).toBe('216px');
  expect(press('ArrowLeft')).toBe(true);
  expect(head('a').style.width).toBe('200px');
  expect(press('Enter')).toBe(false);
});

it('O6: the increment accessibility action widens the column', () => {
  table(); layout();
  act(() => accessibilityAction(handle())({ nativeEvent: { actionName: 'increment' } } as AccessibilityActionEvent));
  expect(head('a').style.width).toBe('216px');
});

it('O7: clicking the handle does not sort', () => {
  const onSortChange = vi.fn();
  table({ onSortChange }); layout();
  fireEvent.click(handle());
  expect(onSortChange).not.toHaveBeenCalled();
  expect(head('a').getAttribute('aria-sort')).toBe('none');
});

it('O8: a fixed-width column and a resizable: false column get no handle', () => {
  table({ columns: [{ ...columns[0], resizable: false }, { ...columns[1], width: 120 }, columns[2],
    { id: 'd', header: 'Delta', render: renderRow }] });
  expect(screen.queryByTestId('order-table-resize-a')).toBeNull();
  expect(screen.queryByTestId('order-table-resize-b')).toBeNull();
  expect(screen.getByTestId('order-table-resize-c')).toBeTruthy();
  expect(screen.queryByTestId('order-table-resize-d')).toBeNull();
  expect(head('b').style.width).toBe('120px');
});

it('O9: skeleton cells follow the resized widths', () => {
  table({ loading: true, items: [] }); layout(); drag(40);
  for (const row of screen.getAllByTestId('order-table-skeleton-row')) {
    const cells = within(row).getAllByRole('cell');
    expect(cells.map((cell) => cell.style.width)).toEqual(['240px', '100px', '', '56px']);
  }
});

it('O10: a new table does not retain resized widths', () => {
  const first = table(); layout(); drag(40);
  expect(head('a').style.width).toBe('240px');
  first.unmount(); table(); layout();
  expect(head('a').style.width).toBe('');
});

it('O11: the keyboard ring still moves after a resize', () => {
  table(); layout(); drag(40);
  // The first ↓ focuses the first drawn row, the second moves to the next.
  const keyboard = screen.getByTestId('order-table-keyboard');
  fireEvent.keyDown(keyboard, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByTestId('order-table-row-r1'));
  fireEvent.keyDown(keyboard, { key: 'ArrowDown' });
  const row = screen.getByTestId('order-table-row-r2');
  expect(document.activeElement).toBe(row);
  expect(row.getAttribute('data-class') ?? '').toContain('web:outline-primary');
  expect(cellsOf('r2')[0].style.width).toBe('240px');
});

it('O12: frozen heads and cells can shrink to the minimum and the last flexible head keeps it', () => {
  table(); layout(); drag(40);
  for (const node of [head('a'), cellsOf('r1')[0], cellsOf('r2')[0]]) {
    expect(node.style.flexShrink).toBe('1');
    expect(node.style.minWidth).toBe('64px');
  }
  expect(head('c').style.minWidth).toBe('64px');
});
