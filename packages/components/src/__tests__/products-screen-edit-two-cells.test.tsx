import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectorProvider, type Cashier, type ProductEdit, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useProductEdit } from '@tallyui/pos';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

afterEach(cleanup);

it('C1 sends both regular price and name when both cells blur during the same read', async () => {
  const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
    prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
  const target = { productId: doc.id };
  const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
  const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
  const basis = { currency: 'EUR', taxInclusive: false };
  const snapshot = { basePrice: { amount: 1750, ...basis }, name: { value: 'Mug' } };
  let resolve!: (value: ProductEditSnapshot) => void;
  const reading = new Promise<ProductEditSnapshot>((accept) => { resolve = accept; });
  const read = vi.fn<ProductEdit['read']>().mockReturnValue(reading);
  const update = vi.fn<ProductEdit['update']>().mockResolvedValue({ status: 'saved', snapshot });
  const productEdit = { read, update };
  function Table() {
    const edit = useProductEdit({ productEdit, context, cashier, targetOf: () => target }) ?? undefined;
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit, nameEdit: edit })} />;
  }
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <Table />
  </ConnectorProvider>);
  const row = within(screen.getByTestId('product-row-tracked'));
  const price = row.getByRole('textbox', { name: 'Regular price' });
  fireEvent.focus(price);
  fireEvent.change(price, { target: { value: '99' } });
  fireEvent.blur(price);
  fireEvent.click(row.getByTestId('product-edit-name'));
  const name = row.getByRole('textbox', { name: 'Name' });
  fireEvent.change(name, { target: { value: 'Cup' } });
  fireEvent.blur(name);
  expect(read).toHaveBeenCalledExactlyOnceWith(context, target);
  expect(update).not.toHaveBeenCalled();

  await act(async () => resolve(snapshot));
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledWith(context, target, { field: 'basePrice', from: 1750, to: 9900, basis });
  expect(update).toHaveBeenCalledWith(context, target, { field: 'name', from: 'Mug', to: 'Cup' });
});
