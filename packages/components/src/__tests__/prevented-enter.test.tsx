// #3420: a table row does nothing on an Enter that the app prevented (its own barcode scanner listener).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { CustomersList } from '../customer/customers-list';
import { OrderTable } from '../order/order-table';
import { ProductTable } from '../product/product-table';

// jsdom's window is 0x0, a phone; a wide one draws the tables.
const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => dimensions,
}));

const columns = [{ id: 'name', header: 'Name', render: (doc: { name: string }) => <Text>{doc.name}</Text> }];
const items = [{ id: 'a', name: 'Apple' }, { id: 'b', name: 'Bread' }];

const removals: (() => void)[] = [];
const stopListening = () => { for (const remove of removals.splice(0)) remove(); };
/** The app's own listener: it prevents every key, in the capture phase on window or bubbling on React's root. */
const listen = (target: Window | HTMLElement, capture: boolean) => {
  const prevent = (event: Event) => event.preventDefault();
  target.addEventListener('keydown', prevent, capture);
  removals.push(() => target.removeEventListener('keydown', prevent, capture));
};
afterEach(() => { stopListening(); cleanup(); });

/** Focuses the node and sends it a real keydown and keyup; returns whether the keydown was prevented. */
const press = (node: HTMLElement, key = 'Enter') => {
  act(() => node.focus());
  expect(document.activeElement).toBe(node);
  const prevented = !fireEvent.keyDown(node, { key });
  fireEvent.keyUp(node, { key });
  return prevented;
};

const product = (showAddButton: boolean) => () => {
  const picked = vi.fn();
  const { container } = render(<ProductTable items={items} columns={columns} onSelect={picked} showAddButton={showAddButton} />);
  return { picked, container, row: screen.getByTestId('product-row-a') };
};
const customers = () => {
  const picked = vi.fn();
  const { container } = render(<CustomersList customers={items} query="" onQueryChange={() => {}} onOpen={picked} />);
  return { picked, container, row: screen.getByTestId('customers-list-row-a') };
};
const orders = () => {
  const picked = vi.fn();
  render(<OrderTable items={items} columns={columns} getRowId={(row) => row.id} sortItems={false} onOpen={picked} />);
  return { picked, row: screen.getByTestId('order-table-row-a') };
};

describe.each([
  ['ProductTable (E1-E5, E7)', product(false)],
  ['ProductTable with the add column (E8)', product(true)],
  ['CustomersList (E10)', customers],
])('%s: Enter on the focused row', (_, setup) => {
  it('prevented in the capture phase: nothing', () => {
    const { picked, row } = setup();
    expect(row.getAttribute('role')).toBe('row');
    listen(window, true);
    expect(press(row)).toBe(true);
    expect(picked).not.toHaveBeenCalled();
  });

  it('prevented on the React root, after React\'s own listener: nothing', () => {
    const { picked, row, container } = setup();
    listen(container, false);
    expect(press(row)).toBe(true);
    expect(picked).not.toHaveBeenCalled();
  });

  it('not prevented: once, also right before and right after a prevented one', () => {
    const { picked, row } = setup();
    expect(press(row)).toBe(false);
    expect(picked).toHaveBeenCalledTimes(1);
    expect(picked).toHaveBeenCalledWith(items[0]);
    listen(window, true);
    press(row);
    expect(picked).toHaveBeenCalledTimes(1);
    stopListening();
    press(row);
    expect(picked).toHaveBeenCalledTimes(2);
  });

  it('a mouse click right after a prevented one: once', () => {
    const { picked, row } = setup();
    listen(window, true);
    press(row);
    fireEvent.click(row);
    expect(picked).toHaveBeenCalledTimes(1);
  });
});

it('E6: a prevented Space does nothing; an ordinary one selects once', () => {
  const { picked, row } = product(false)();
  listen(window, true);
  press(row, ' ');
  expect(picked).not.toHaveBeenCalled();
  stopListening();
  press(row, ' ');
  expect(picked).toHaveBeenCalledTimes(1);
});

it('E9: Enter on the + button is left to the browser, whose click selects once', () => {
  const { picked } = product(true)();
  const add = screen.getByTestId('product-row-add-a');
  expect(add.tagName).toBe('BUTTON');
  expect(press(add)).toBe(false);
  expect(picked).not.toHaveBeenCalled();
  fireEvent.click(add); // jsdom does not make the click a browser makes of Enter on a button.
  expect(picked).toHaveBeenCalledTimes(1);
});

it('E11: OrderTable ignores an Enter and an arrow key prevented in the capture phase', () => {
  const { picked, row } = orders();
  listen(window, true);
  press(row);
  expect(picked).not.toHaveBeenCalled();
  press(row, 'ArrowDown');
  expect(document.activeElement).toBe(row);
});

it('E12: OrderTable opens once on an ordinary Enter, and an arrow key moves the focus', () => {
  const { picked, row } = orders();
  press(row);
  expect(picked).toHaveBeenCalledTimes(1);
  expect(picked).toHaveBeenCalledWith(items[0]);
  press(row, 'ArrowDown');
  expect(document.activeElement).toBe(screen.getByTestId('order-table-row-b'));
});
