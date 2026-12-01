import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { META_CHANGE_REFUSED, META_INVALID } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { click, SaleHarness, sale } from './sale-harness';

afterEach(cleanup);

function seed(noteSheet: { customFields?: boolean }, tenderLedger = false) {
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
  expect(sale.error).not.toBe(META_CHANGE_REFUSED);
});

it('CC7 Cancel clears a refused add alert without closing the sheet', { timeout: 20_000 }, () => {
  seed({ customFields: true });
  const sheet = openDetails();
  click('Add custom field'); change('New field key', '_secret'); click('Add');
  expect(sheet.getByTestId('order-custom-fields-error').textContent).toBe(META_INVALID);
  fireEvent.click(sheet.getByTestId('order-custom-field-new-cancel'));
  expect(within(screen.getByTestId('order-note-sheet')).queryByTestId('order-custom-fields-error')).toBeNull();
});
