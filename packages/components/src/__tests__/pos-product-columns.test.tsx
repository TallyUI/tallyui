import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ConnectorProvider, type ProductTraits } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { DEFAULT_CATALOGUE_TABLE_COLUMNS } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { posProductColumns, usePosProductColumns, type PosProductColumnsOptions } from '../product/pos-product-columns';

const all = { name: true, sku: true, barcode: true, type: true, stock: true, price: true };
const tracked = { id: 'mug', title: 'Mug', categories: [{ name: 'Home' }, { name: 'Gifts' }],
  variants: [{ id: 'm', sku: 'A1', barcode: '123', manage_inventory: true, inventory_quantity: 5 }] };
const untracked = { id: 'card', title: 'Gift card', is_giftcard: true,
  variants: [{ id: 'c', sku: 'B2', manage_inventory: false }] };
const wrapper = ({ children }: { children: ReactNode }) => <ConnectorProvider connector={medusaConnector}>{children}</ConnectorProvider>;
function Table({ options }: { options?: PosProductColumnsOptions }) {
  return <ProductTable items={[tracked, untracked]} columns={usePosProductColumns(options)} />;
}
const row = (id: string) => within(screen.getByTestId('product-row-' + id));
afterEach(cleanup);

it('shows only Product Name and Price by default', () => {
  expect(posProductColumns(medusaProductTraits).map((column) => column.header)).toEqual(['Product Name', 'Price']);
});

it('shows the enabled till columns in v2 order, without image, actions or cost of goods sold', () => {
  const columns = posProductColumns(medusaProductTraits, undefined, { show: all });
  expect(columns.map((column) => column.header)).toEqual(['Product Name', 'SKU', 'Barcode', 'Type', 'Stock', 'Price']);
  expect(columns.map((column) => column.id)).toEqual(['name', 'sku', 'barcode', 'type', 'stock', 'price']);
});

it('keeps the same columns for equivalent options literals', () => {
  const { result, rerender } = renderHook(() => usePosProductColumns({ show: { sku: true }, underName: { stock: false } }), { wrapper });
  const first = result.current;
  rerender();
  expect(result.current).toBe(first);
});

it('merges the selected lines under the name over the stock and category defaults', () => {
  const { rerender } = render(<Table />, { wrapper });
  const mug = row('mug');
  expect(mug.getByTestId('pos-product-under-stock').textContent).toBe('In stock: 5');
  expect(mug.getByTestId('pos-product-under-categories').textContent).toBe('Home, Gifts');
  expect(mug.queryByTestId('pos-product-under-sku')).toBeNull();
  expect(mug.queryByTestId('pos-product-under-barcode')).toBeNull();
  rerender(<Table options={{ underName: { stock: false, sku: true } }} />);
  expect(mug.queryByTestId('pos-product-under-stock')).toBeNull();
  expect(mug.getByTestId('pos-product-under-sku').textContent).toBe('A1');
  expect(mug.getByTestId('pos-product-under-categories').textContent).toBe('Home, Gifts');
});

it('omits untracked stock under the name and shows a dash in the Stock column', () => {
  render(<Table options={{ show: { stock: true } }} />, { wrapper });
  const card = row('card');
  expect(card.queryByTestId('pos-product-under-stock')).toBeNull();
  expect(card.getAllByRole('cell')[1].textContent).toBe('—');
});

it('PC-defaults: the pos default setting draws the same columns and lines as no options', () => {
  const ids = (options?: PosProductColumnsOptions) =>
    posProductColumns(medusaProductTraits, undefined, options).map((column) => column.id);
  expect(ids(DEFAULT_CATALOGUE_TABLE_COLUMNS)).toEqual(ids());
  const lines = () => row('mug').queryAllByTestId(/^pos-product-under-/).map((element) => element.getAttribute('data-testid'));
  const { rerender } = render(<Table />, { wrapper });
  const plain = lines();
  expect(plain).toEqual(['pos-product-under-stock', 'pos-product-under-categories']);
  rerender(<Table options={DEFAULT_CATALOGUE_TABLE_COLUMNS} />);
  expect(lines()).toEqual(plain);
});

it('PT1: uses the traits it is given instead of the provider\'s', () => {
  const filtered: ProductTraits = { ...medusaProductTraits, getSku: () => 'HIDDEN-SKU-FILTERED',
    getCategoryNames: (doc) => medusaProductTraits.getCategoryNames(doc).filter((name) => name !== 'Gifts') };
  function Filtered({ traits }: { traits?: ProductTraits }) {
    return <ProductTable items={[tracked]} columns={usePosProductColumns({ show: { sku: true } }, traits)} />;
  }
  const { rerender } = render(<Filtered traits={filtered} />, { wrapper });
  expect(row('mug').getByTestId('pos-product-under-categories').textContent).toBe('Home');
  expect(screen.getByTestId('product-row-mug').textContent).not.toContain('Gifts');
  expect(row('mug').getAllByRole('cell')[1].textContent).toBe('HIDDEN-SKU-FILTERED');
  rerender(<Filtered />);
  expect(row('mug').getByTestId('pos-product-under-categories').textContent).toBe('Home, Gifts');
});

it('orders the rows by Type, then by SKU, when their headers are pressed', () => {
  render(<Table options={{ show: { type: true, sku: true } }} />, { wrapper });
  const rows = () => screen.getAllByTestId(/^product-row-/).map((element) => element.getAttribute('data-testid'));
  fireEvent.click(screen.getByRole('button', { name: 'Sort by Type' }));
  expect(rows()).toEqual(['product-row-card', 'product-row-mug']);
  fireEvent.click(screen.getByRole('button', { name: 'Sort by SKU' }));
  expect(rows()).toEqual(['product-row-mug', 'product-row-card']);
  fireEvent.click(screen.getByRole('button', { name: 'Sort by SKU' }));
  expect(rows()).toEqual(['product-row-card', 'product-row-mug']);
});
