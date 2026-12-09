import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createOrderBuilder, META_INVALID } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { click, pricing, SaleHarness, sale } from './sale-harness';

afterEach(cleanup);

function seed(noteSheet: { customFields?: boolean; onPrint?: () => void }, tenderLedger = false) {
  render(<><SaleHarness capabilities={{ orderCreate: 12 }}>
    {(sale) => <Cart sale={sale} checkout={{ onCheckout: vi.fn() }} noteSheet={noteSheet} tenderLedger={tenderLedger ? {} : undefined} />}
  </SaleHarness><PortalHost /></>);
  act(() => { sale.addCustomLine({ name: 'Item', priceMinor: 1000 }); });
}

function openDetails() {
  click('More actions');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Order details' }));
  return within(screen.getByTestId('order-note-sheet'));
}

const change = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

it('CC1 without customFields the sheet has no custom fields', { timeout: 20_000 }, () => {
  seed({});
  expect(openDetails().queryByTestId('order-custom-fields')).toBeNull();
});

it('CC2 adds, edits and removes a field on the sale', { timeout: 20_000 }, () => {
  seed({ customFields: true });
  openDetails(); click('Add custom field'); change('New field key', 'Gift'); change('New field value', 'Yes'); click('Add');
  expect(sale.order.meta).toEqual([{ key: 'Gift', value: 'Yes' }]);
  change('Gift', 'No');
  expect(sale.order.meta).toEqual([{ key: 'Gift', value: 'No' }]);
  click('Remove Gift');
  expect(sale.order.meta ?? []).toEqual([]);
});

it("CC3 a refused key shows the sale's refusal in the sheet", { timeout: 20_000 }, () => {
  seed({ customFields: true });
  const sheet = openDetails();
  click('Add custom field'); change('New field key', '_secret'); click('Add');
  const alert = sheet.getByTestId('order-custom-fields-error');
  expect(alert.getAttribute('role')).toBe('alert');
  expect(alert.textContent).toBe(META_INVALID);
  expect(alert.textContent).toContain('does not start with "_"');
  expect(sheet.getByTestId('order-custom-field-new')).toBeTruthy();
  expect(sale.order.meta ?? []).toEqual([]);
});

it('CC4 a refusal is cleared when the sheet is reopened', { timeout: 20_000 }, () => {
  seed({ customFields: true });
  const sheet = openDetails();
  click('Add custom field'); change('New field key', '_secret'); click('Add');
  expect(sheet.getByTestId('order-custom-fields-error').textContent).toBe(META_INVALID);
  fireEvent.click(sheet.getByTestId('order-custom-field-new-cancel'));
  fireEvent.click(sheet.getByTestId('order-note-close'));
  expect(openDetails().queryByTestId('order-custom-fields-error')).toBeNull();
});

it('CC5 an unrelated sale error is not shown under custom fields', { timeout: 20_000 }, async () => {
  const { TAX_EXEMPT_UNAVAILABLE } = await import('@tallyui/pos');
  seed({ customFields: true });
  const sheet = openDetails();
  click('Add custom field'); change('New field key', '_secret'); click('Add');
  expect(sheet.getByTestId('order-custom-fields-error').textContent).toBe(META_INVALID);
  act(() => { expect(sale.setTaxExempt(true)).toBe(false); });
  expect(sale.error).toBe(TAX_EXEMPT_UNAVAILABLE);
  expect(sale.error).not.toBe(META_INVALID);
  expect(within(screen.getByTestId('order-note-sheet')).queryByTestId('order-custom-fields-error')).toBeNull();
});

it('CC6 custom fields are read-only in tender', { timeout: 20_000 }, () => {
  seed({ customFields: true }, true);
  openDetails(); click('Add custom field'); change('New field key', 'Gift'); change('New field value', 'Yes'); click('Add');
  fireEvent.click(screen.getByTestId('order-note-close'));
  act(() => { sale.startTender('cash'); });
  fireEvent.click(screen.getByTestId('cart-tender-order-details'));
  const sheet = within(screen.getByTestId('order-note-sheet'));
  expect(sheet.getByRole<HTMLInputElement>('textbox', { name: 'Gift' }).disabled).toBe(true);
  expect(sheet.getByRole<HTMLInputElement>('textbox', { name: 'Gift' }).readOnly).toBe(true);
  expect(sheet.queryByTestId('order-custom-field-remove-0')).toBeNull();
  expect(sheet.queryByTestId('order-custom-field-add')).toBeNull();
});

it('CC7 Cancel clears a refused add alert without closing the sheet', { timeout: 20_000 }, () => {
  seed({ customFields: true });
  const sheet = openDetails();
  click('Add custom field'); change('New field key', '_secret'); click('Add');
  expect(sheet.getByTestId('order-custom-fields-error').textContent).toBe(META_INVALID);
  fireEvent.click(sheet.getByTestId('order-custom-field-new-cancel'));
  expect(within(screen.getByTestId('order-note-sheet')).queryByTestId('order-custom-fields-error')).toBeNull();
});

it('CC8 custom fields are read-only in the cart once money is taken', { timeout: 20_000 }, () => {
  const taxContext = { getTaxRatePpm: () => 0, pricesIncludeTax: false };
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
  builder.addLine({ productId: 'coffee', name: 'Coffee', storeLineId: '7', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'Cash', storePaymentId: 'p1', locked: true });
  render(<><SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12 }}>
    {(sale) => <Cart sale={sale} checkout={{ onCheckout: vi.fn() }} noteSheet={{ customFields: true }} />}
  </SaleHarness><PortalHost /></>);
  act(() => { expect(sale.openStoreOrder(builder.getSnapshot())).toBeNull(); });
  expect(sale.stage.kind).toBe('cart');
  act(() => { expect(sale.setMeta('Gift', 'Yes')).toBe(false); });
  const sheet = openDetails();
  expect(sheet.queryByTestId('order-custom-field-add')).toBeNull();
  expect(sheet.getByTestId('order-custom-fields-read-only')).toBeTruthy();
});

it('P4 Print on Order details closes the sheet and calls the host onPrint', { timeout: 20_000 }, () => {
  const onPrint = vi.fn();
  seed({ onPrint });
  fireEvent.click(openDetails().getByTestId('order-note-print'));
  expect(onPrint).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('order-note-sheet')).toBeNull();
});
