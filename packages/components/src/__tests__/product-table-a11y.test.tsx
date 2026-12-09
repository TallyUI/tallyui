import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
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

  it('A4: without onSelect nothing is pressable and the row has role row', () => {
    render(<ProductTable items={items} columns={columns} />);
    const row = screen.getByTestId('product-row-1');
    expect(row.getAttribute('role')).toBe('row');
    expect(row.getAttribute('tabindex')).toBeNull();
    expect(screen.queryAllByRole('button').filter((button) => row.contains(button))).toHaveLength(0);
  });
});
