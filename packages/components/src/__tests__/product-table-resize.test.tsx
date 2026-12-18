import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PanResponder, Text, type AccessibilityActionEvent, type GestureResponderEvent,
  type PanResponderCallbacks, type PanResponderGestureState } from 'react-native';
import { ProductTable, type ProductTableProps } from '../product/product-table';
import { findFiber } from './fiber';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, View: (props: ComponentProps<typeof rn.View>) =>
    <rn.View {...props} dataSet={{ ...props.dataSet, class: props.className ?? '' }} /> };
});

const items = [{ id: 'p1' }, { id: 'p2' }];
const renderDoc = (doc: { id: string }) => <Text>{doc.id}</Text>;
const columns = [
  { id: 'a', header: 'Alpha', flex: 2, sortValue: (doc: { id: string }) => doc.id, render: renderDoc },
  { id: 'b', header: 'Beta', render: renderDoc }, { id: 'c', header: 'Gamma', render: renderDoc },
];
const table = (props: Partial<ProductTableProps> = {}) => render(<ProductTable items={items} columns={columns} resizableColumns {...props} />);
const head = (id: string) => screen.getByTestId('product-table-head-' + id);
const handle = () => screen.getByTestId('product-table-resize-a');
// jsdom's focus events do not move :focus-visible, so a test says whether the focus is keyboard focus.
const focusVisible = (visible: boolean) => {
  const node = handle();
  Object.defineProperty(node, 'matches', { configurable: true,
    value: (selector: string) => selector === ':focus-visible' ? visible : Element.prototype.matches.call(node, selector) });
};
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

function accessibilityAction(node: HTMLElement) {
  const fiber = findFiber(node, (fiber) => !!fiber.memoizedProps?.onAccessibilityAction);
  return fiber!.memoizedProps!.onAccessibilityAction as (event: AccessibilityActionEvent) => void;
}

beforeEach(() => {
  configs.length = 0;
  const real = PanResponder.create.bind(PanResponder);
  vi.spyOn(PanResponder, 'create').mockImplementation((config) => { configs.push(config); return real(config); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('C1: handles and pixel widths are opt-in', () => {
  render(<ProductTable columns={columns} items={items} />);
  expect(screen.queryAllByTestId(/^product-table-resize-/)).toHaveLength(0);
  for (const node of [...screen.getAllByRole('columnheader'), ...screen.getAllByRole('cell')]) expect(node.style.width).toBe('');
});

it('C2: every head except the last has a named separator', () => {
  table();
  expect(screen.getAllByRole('separator')).toEqual([handle(), screen.getByTestId('product-table-resize-b')]);
  expect(screen.getByRole('separator', { name: 'Resize Alpha column' })).toBe(handle());
  expect(screen.queryByTestId('product-table-resize-c')).toBeNull();
});

it('C3: the handle waits for layout before exposing its range or consuming keys', () => {
  table();
  expect(handle().getAttribute('aria-valuenow')).toBeNull();
  expect(press('ArrowRight')).toBe(false);
  expect(head('a').style.width).toBe('');
  layout();
  expect(handle().getAttribute('aria-valuenow')).toBe('200');
  expect(handle().getAttribute('aria-valuemin')).toBe('64');
  expect(handle().getAttribute('aria-valuemax')).toBe('436');
});

it('C4: dragging fixes the head and both row cells; only the last column stays flexible', () => {
  table(); layout(); drag(40);
  const cells = items.map(({ id }) => screen.getAllByText(id)[0].closest<HTMLElement>('[role="cell"]')!);
  for (const node of [head('a'), ...cells]) {
    expect(node.style.width).toBe('240px');
    expect(node.style.flexGrow).toBe('0');
    expect(node.style.flexBasis).toBe('240px');
  }
  expect(head('b').style.width).toBe('100px');
  expect(head('c').style.width).toBe('');
  expect(head('c').style.flexGrow).toBe('1');
});

it('C5: both drag limits stay fixed at grant', () => {
  table(); layout(); grant(); move(-1000);
  expect(head('a').style.width).toBe('64px');
  move(1000); release(1000);
  expect(head('a').style.width).toBe('436px');
});

it('C6: arrow keys resize by 16 px and leave other keys alone', () => {
  table(); layout();
  expect(press('ArrowRight')).toBe(true);
  expect(head('a').style.width).toBe('216px');
  expect(press('ArrowLeft')).toBe(true);
  expect(head('a').style.width).toBe('200px');
  expect(press('Enter')).toBe(false);
});

it('C7: the increment accessibility action widens the column', () => {
  table(); layout();
  act(() => accessibilityAction(handle())({ nativeEvent: { actionName: 'increment' } } as AccessibilityActionEvent));
  expect(head('a').style.width).toBe('216px');
});

it('C8: clicking the handle does not sort', () => {
  table(); layout();
  expect(head('a').getAttribute('aria-sort')).toBe('none');
  fireEvent.click(handle());
  expect(head('a').getAttribute('aria-sort')).toBe('none');
});

it('C9: a new table does not retain resized widths', () => {
  const first = table(); layout(); drag(40);
  expect(head('a').style.width).toBe('240px');
  first.unmount(); table(); layout();
  expect(head('a').style.width).toBe('');
});

it('C10: skeleton cells follow the same widths as the heads', () => {
  table({ loading: true, items: [] }); layout(); drag(40);
  for (const row of screen.getAllByTestId('product-table-skeleton-row')) {
    const cells = within(row).getAllByRole('cell');
    expect(cells.map((cell) => cell.style.width)).toEqual(['240px', '100px', '']);
  }
});

it('C11: a narrow last column does not make ArrowRight shrink the current column', () => {
  table();
  act(() => {
    for (const [id, width] of Object.entries({ a: 200, b: 100, c: 40 })) {
      const node = head(id) as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      node.__reactLayoutHandler({ nativeEvent: { layout: { width } } });
    }
  });
  expect(handle().getAttribute('aria-valuenow')).toBe('200');
  expect(Number(handle().getAttribute('aria-valuemax'))).toBeGreaterThanOrEqual(200);
  press('ArrowRight');
  expect(['', '200px']).toContain(head('a').style.width);
});

it('C12: a resizable columnheader is named by its header alone', () => {
  table();
  const first = screen.getAllByRole('columnheader')[0];
  expect(first.getAttribute('aria-label')).toBe('Alpha');
  expect(screen.getByRole('columnheader', { name: 'Alpha' })).toBe(first);
});

it('C13: a column can opt out of its resize handle', () => {
  table({ columns: [{ ...columns[0], resizable: false }, columns[1], columns[2]] });
  expect(screen.queryByTestId('product-table-resize-a')).toBeNull();
  expect(screen.getByTestId('product-table-resize-b')).toBeTruthy();
});

it('C14: removing the active handle restores table text selection', () => {
  const { container, rerender } = table(); layout(); grant();
  const selector = '[data-class~="web:select-none"]';
  expect(container.querySelector(selector)).toBe(screen.getByRole('table'));
  rerender(<ProductTable items={items} columns={[columns[1], columns[2]]} resizableColumns />);
  expect(container.querySelector(selector)).toBeNull();
});

it('C15: frozen heads and cells can shrink to the minimum and the last head keeps it', () => {
  table(); layout(); drag(40);
  const cells = items.map(({ id }) => screen.getAllByText(id)[0].closest<HTMLElement>('[role="cell"]')!);
  for (const node of [head('a'), ...cells]) {
    expect(node.style.flexShrink).toBe('1');
    expect(node.style.minWidth).toBe('64px');
  }
  expect(head('c').style.minWidth).toBe('64px');
});

it('C16: before a drag only the last head has a minimum width', () => {
  table(); layout();
  expect(head('a').style.minWidth).toBe('');
  expect(head('c').style.minWidth).toBe('64px');
});

const fixed = { id: 'd', header: 'Delta', width: 56, flex: 3, render: renderDoc };

it('W1: fixed width overrides flex even when resizing is off', () => {
  table({ resizableColumns: false, columns: [...columns, fixed] });
  expect(head('d').style.width).toBe('56px');
  expect(head('d').style.flexGrow).not.toBe('3');
  expect(head('d').dataset.class).toContain('flex-none');
  expect(within(screen.getByTestId('product-row-' + items[0].id)).getAllByRole('cell')[3].style.width).toBe('56px');
  expect(within(screen.getByTestId('product-row-' + items[0].id)).getAllByRole('cell')[3].dataset.class).toContain('flex-none');
});

it('W2: neither the last flexible column nor the fixed column has a handle', () => {
  table({ columns: [...columns, fixed] });
  expect(handle()).toBeTruthy();
  expect(screen.getByTestId('product-table-resize-b')).toBeTruthy();
  expect(screen.queryByTestId('product-table-resize-c')).toBeNull();
  expect(screen.queryByTestId('product-table-resize-d')).toBeNull();
});

it('W3: ArrowRight widens a column without measuring the fixed column', () => {
  table({ columns: [...columns, fixed] }); layout();
  expect(press('ArrowRight')).toBe(true);
  expect(head('a').style.width).toBe('216px');
});

it('W4: dragging leaves the fixed head and cell at their declared width', () => {
  table({ columns: [...columns, fixed] }); layout(); press('ArrowRight'); drag(40);
  expect(head('d').style.width).toBe('56px');
  expect(head('d').style.minWidth).toBe('');
  expect(within(screen.getByTestId('product-row-' + items[0].id)).getAllByRole('cell')[3].style.width).toBe('56px');
});

it('W5: every skeleton row respects the fixed column width', () => {
  table({ loading: true, items: [], columns: [...columns, fixed] });
  for (const row of screen.getAllByTestId('product-table-skeleton-row')) {
    expect(within(row).getAllByRole('cell')[3].style.width).toBe('56px');
    expect(within(row).getAllByRole('cell')[3].dataset.class).toContain('flex-none');
  }
});

it('C-bar: the bar is hidden at rest on the web, shows on hover and keyboard focus, and drag wins over both', () => {
  table();
  layout();
  const bar = screen.getByTestId('product-table-resize-a-bar');
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
  expect(bar.getAttribute('data-class')).not.toContain('bg-border');

  fireEvent.pointerEnter(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-border');
  fireEvent.pointerLeave(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');

  focusVisible(true);
  fireEvent.focus(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-border');
  fireEvent.blur(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');

  fireEvent.pointerEnter(handle());
  focusVisible(true);
  fireEvent.focus(handle());
  grant();
  expect(bar.getAttribute('data-class')).toContain('bg-primary');
  expect(bar.getAttribute('data-class')).not.toContain('bg-border');
  release(0);
  expect(bar.getAttribute('data-class')).toContain('bg-border');
  fireEvent.pointerLeave(handle());
  fireEvent.blur(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
});

it('C-bar2: a mouse focus leaves the bar hidden until a key is pressed', () => {
  table();
  layout();
  const bar = screen.getByTestId('product-table-resize-a-bar');
  focusVisible(false);
  fireEvent.focus(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
  press('ArrowRight');
  expect(bar.getAttribute('data-class')).toContain('bg-border');
  fireEvent.blur(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
});

it('C-bar3: any key on a mouse-focused handle shows the bar, not only the arrows', () => {
  table();
  layout();
  const bar = screen.getByTestId('product-table-resize-a-bar');
  focusVisible(false);
  fireEvent.focus(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
  press('Home');
  expect(bar.getAttribute('data-class')).toContain('bg-border');
  fireEvent.blur(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
  fireEvent.focus(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
  press('Enter');
  expect(bar.getAttribute('data-class')).toContain('bg-border');
  fireEvent.blur(handle());
  expect(bar.getAttribute('data-class')).toContain('bg-transparent');
});
