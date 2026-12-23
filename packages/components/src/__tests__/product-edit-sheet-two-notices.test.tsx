import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController, ProductEditNotice } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';

afterEach(cleanup);

const doc = { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const target = { productId: doc.id };
const nameNotice: ProductEditNotice = { kind: 'refused', field: 'name', code: 'invalid', message: 'Name refused' };

function renderSheet() {
  const cell: ProductEditCell = {
    phase: 'open', snapshot: { name: { value: 'Mug' }, basePrice: { amount: 1750, currency: 'EUR', taxInclusive: false } },
    notice: { kind: 'refused', field: 'basePrice', code: 'invalid', message: 'Price refused' }, earlierNotices: [nameNotice],
  };
  const dismiss = vi.fn<ProductEditController['dismiss']>();
  const edit = { targetOf: () => target, stateOf: () => cell, open: vi.fn(), commit: vi.fn(), dismiss };
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open onOpenChange={vi.fn()} />
    <PortalHost />
  </ConnectorProvider>);
  return dismiss;
}

it('B1 shows both refusals at their own rows', () => {
  renderSheet();
  const name = within(screen.getByTestId('product-edit-sheet-row-name'));
  const price = within(screen.getByTestId('product-edit-sheet-row-basePrice'));
  expect(name.getByTestId('product-edit-sheet-notice-name').textContent).toContain('Name refused');
  expect(price.getByTestId('product-edit-notice').textContent).toContain('Price refused');
});

it('B2 dismisses the name refusal by identity', async () => {
  const dismiss = renderSheet();
  await act(() => { fireEvent.click(screen.getByTestId('product-edit-sheet-notice-name-dismiss')); });
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(target, nameNotice);
  expect(dismiss.mock.calls[0][1]).toBe(nameNotice);
});
