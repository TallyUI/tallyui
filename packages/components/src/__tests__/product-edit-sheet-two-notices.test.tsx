import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditTarget, type ProductTraits } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController, ProductEditNotice } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';

afterEach(cleanup);

const doc = { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const target = { productId: doc.id };
const nameNotice: ProductEditNotice = { kind: 'refused', field: 'name', code: 'invalid', message: 'Name refused' };

function renderSheet(cell: ProductEditCell = {
    phase: 'open', snapshot: { name: { value: 'Mug' }, basePrice: { amount: 1750, currency: 'EUR', taxInclusive: false } },
    notice: { kind: 'refused', field: 'basePrice', code: 'invalid', message: 'Price refused' }, earlierNotices: [nameNotice],
  }, current: ProductEditTarget = target, traits: ProductTraits = medusaProductTraits) {
  const dismiss = vi.fn<ProductEditController['dismiss']>();
  const edit = { targetOf: () => current, stateOf: () => cell, open: vi.fn(), commit: vi.fn(), dismiss };
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <ProductEditSheet doc={doc} edit={edit} traits={traits} open onOpenChange={vi.fn()} />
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

it('B3 shows a single barcode refusal in its row and dismisses it', async () => {
  const dismiss = renderSheet({ phase: 'open', snapshot: {}, notice: { kind: 'refused', field: 'barcode', code: 'invalid' } });
  const notice = screen.getByTestId('product-edit-sheet-notice-barcode');
  expect(screen.getByTestId('product-edit-sheet-row-barcode').contains(notice)).toBe(true);
  await act(() => { fireEvent.click(within(notice).getByTestId('product-edit-sheet-notice-barcode-dismiss')); });
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(target);
});

it('B4 describes a barcode conflict with the fresh barcode', () => {
  const snapshot = { barcode: { value: '123' } };
  renderSheet({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'barcode', snapshot } });
  expect(screen.getByTestId('product-edit-sheet-notice-barcode').textContent).toContain('123');
});

const statusNotice: ProductEditNotice = { kind: 'refused', field: 'status', code: 'invalid' };

it('B5 shows the status refusal once above the rows with Dismiss when status is absent', async () => {
  const dismiss = renderSheet({ phase: 'open', snapshot: {}, notice: statusNotice });
  const notice = screen.getByTestId('product-edit-sheet-notice-status');
  expect(notice.compareDocumentPosition(screen.getByTestId('product-edit-sheet-tabs'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await act(() => { fireEvent.click(within(notice).getByTestId('product-edit-sheet-notice-status-dismiss')); });
  expect(dismiss).toHaveBeenCalledExactlyOnceWith(target);
});

it('B6 shows the status refusal only in the status row when present', () => {
  const status = { value: 'published', options: [{ value: 'published', label: 'Published', leavesTill: false }] };
  renderSheet({ phase: 'open', snapshot: { status }, notice: statusNotice });
  const notice = screen.getByTestId('product-edit-sheet-notice-status');
  expect(screen.getByTestId('product-edit-sheet-row-status').contains(notice)).toBe(true);
});

it('B7 shows the name refusal once above the rows for a variant', () => {
  renderSheet({ phase: 'open', snapshot: {}, notice: nameNotice }, { ...target, variantId: 'grey' });
  const notice = screen.getByTestId('product-edit-sheet-notice-name');
  expect(notice.compareDocumentPosition(screen.getByTestId('product-edit-sheet-tabs'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('B8 shows a keyed meta refusal once above the rows when meta is absent', () => {
  renderSheet({ phase: 'open', snapshot: {}, notice: { kind: 'refused', field: 'meta', key: 'size', code: 'invalid' } });
  const notice = screen.getByTestId('product-edit-sheet-notice-meta');
  expect(notice.compareDocumentPosition(screen.getByTestId('product-edit-sheet-tabs'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('B9 shows a meta refusal without a key only in the writable meta row', () => {
  const meta = { values: {}, locked: [], lockedPrefixes: [] };
  renderSheet({ phase: 'open', snapshot: { meta }, notice: { kind: 'refused', field: 'meta', code: 'invalid' } });
  const notice = screen.getByTestId('product-edit-sheet-notice-meta');
  expect(screen.getByTestId('product-edit-sheet-row-meta').contains(notice)).toBe(true);
});

it('B10 offers Read again only on the last idle notice', () => {
  renderSheet({ phase: 'idle', snapshot: null, notice: { kind: 'unconfirmed', field: 'name', error: new Error('offline') },
    earlierNotices: [{ kind: 'refused', field: 'sku', code: 'invalid', message: 'SKU refused' }] });
  const notices = screen.getAllByTestId('product-edit-sheet-read-notice');
  expect(notices).toHaveLength(2);
  expect(notices[0].textContent).toContain('SKU refused');
  expect(notices[1].textContent).toContain('The store did not confirm the change.');
  expect(notices[1].contains(screen.getByTestId('product-edit-sheet-read-again'))).toBe(true);
});

it('B11 shows a sale price refusal once above the rows when sale prices are disabled', () => {
  renderSheet({ phase: 'open', snapshot: {}, notice: { kind: 'refused', field: 'salePrice', code: 'invalid' } },
    target, { ...medusaProductTraits, salePrices: false });
  const notice = screen.getByTestId('product-edit-sheet-notice-salePrice');
  expect(notice.compareDocumentPosition(screen.getByTestId('product-edit-sheet-tabs'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('B12 shows an unconfirmed status once above the rows while reading without a snapshot', () => {
  renderSheet({ phase: 'reading', snapshot: null, notice: { kind: 'unconfirmed', field: 'status', error: new Error('offline') } });
  const notice = screen.getByTestId('product-edit-sheet-notice-status');
  expect(notice.compareDocumentPosition(screen.getByTestId('product-edit-sheet-tabs'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});
