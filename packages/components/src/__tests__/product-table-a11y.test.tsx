import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Platform, Text } from 'react-native';
import { ProductTable, type ProductTableColumn } from '../product/product-table';

// #2011: a pressable row keeps role row, so no button wraps the row or its cells.
const items = [{ id: 1, name: 'Apple' }];
const columns: ProductTableColumn<(typeof items)[number]>[] = [
  { id: 'name', header: 'Name', render: (doc) => <Text>{doc.name}</Text> },
];

const noButtonWrapsRowsOrCells = () => {
  for (const button of screen.queryAllByRole('button')) {
    expect(button.querySelector('[role="row"], [role="cell"]')).toBeNull();
  }
};

afterEach(() => cleanup());

describe('ProductTable row a11y', () => {
  it('A1: with onSelect and no add button the row has role row and no button holds a row or cell', () => {
    render(<ProductTable items={items} columns={columns} onSelect={() => {}} />);
    const row = screen.getByTestId('product-row-1');
    expect(row.getAttribute('role')).toBe('row');
    expect(row.closest('[role="button"], button')).toBeNull();
    expect(row.getAttribute('tabindex')).toBe('0');
    noButtonWrapsRowsOrCells();
  });

  it('A2: with showAddButton the row has role row, no button holds a row or cell, and the row is out of the tab order', () => {
    render(<ProductTable items={items} columns={columns} onSelect={() => {}} showAddButton />);
    const row = screen.getByTestId('product-row-1');
    expect(row.getAttribute('role')).toBe('row');
    expect(row.closest('[role="button"], button')).toBeNull();
    expect(row.getAttribute('tabindex')).toBe('-1');
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeTruthy();
    noButtonWrapsRowsOrCells();
  });

  it.each([false, true])('A3: pressing the row calls onSelect once (showAddButton %s)', (showAddButton) => {
    const onSelect = vi.fn();
    render(<ProductTable items={items} columns={columns} onSelect={onSelect} showAddButton={showAddButton} />);
    fireEvent.click(screen.getByText('Apple'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(items[0]);
  });

  // #2045: react-native-web presses only button-like targets on Space, so the row handles Space itself.
  it('A5: Space on the row without add button calls onSelect once and prevents the default', () => {
    const onSelect = vi.fn();
    render(<ProductTable items={items} columns={columns} onSelect={onSelect} />);
    expect(fireEvent.keyDown(screen.getByTestId('product-row-1'), { key: ' ' })).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(items[0]);
  });

  it('A6: a repeated Space, or Space on an element inside the row, does not call onSelect', () => {
    const onSelect = vi.fn();
    render(<ProductTable items={items} columns={columns} onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByTestId('product-row-1'), { key: ' ', repeat: true });
    fireEvent.keyDown(screen.getByText('Apple'), { key: ' ' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('A7: with showAddButton Space on the row does not call onSelect', () => {
    const onSelect = vi.fn();
    render(<ProductTable items={items} columns={columns} onSelect={onSelect} showAddButton />);
    fireEvent.keyDown(screen.getByTestId('product-row-1'), { key: ' ' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('A8: on native the selectable row without add button is a button; with showAddButton it stays a row', () => {
    const os = Platform.OS;
    try {
      (Platform as { OS: string }).OS = 'ios';
      render(<ProductTable items={items} columns={columns} onSelect={() => {}} />);
      expect(screen.getByTestId('product-row-1').getAttribute('role')).toBe('button');
      cleanup();
      render(<ProductTable items={items} columns={columns} onSelect={() => {}} showAddButton />);
      expect(screen.getByTestId('product-row-1').getAttribute('role')).toBe('row');
    } finally {
      (Platform as { OS: string }).OS = os;
    }
  });

  it('A4: without onSelect nothing is pressable and the row has role row', () => {
    render(<ProductTable items={items} columns={columns} />);
    const row = screen.getByTestId('product-row-1');
    expect(row.getAttribute('role')).toBe('row');
    expect(row.getAttribute('tabindex')).toBeNull();
    expect(screen.queryAllByRole('button').filter((button) => row.contains(button))).toHaveLength(0);
  });
});
