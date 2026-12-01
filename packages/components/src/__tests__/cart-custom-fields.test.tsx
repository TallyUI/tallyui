import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { META_INVALID } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { click, SaleHarness, sale } from './sale-harness';

afterEach(cleanup);

function seed(noteSheet: { customFields?: boolean }) {
  render(<><SaleHarness capabilities={{ orderCreate: 12 }}>
    {(sale) => <Cart sale={sale} checkout={{ onCheckout: vi.fn() }} noteSheet={noteSheet} />}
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
  openDetails(); click('Add custom field'); change('Key', 'Gift'); change('Value', 'Yes'); click('Add');
  expect(sale.order.meta).toEqual([{ key: 'Gift', value: 'Yes' }]);
  change('Gift', 'No');
  expect(sale.order.meta).toEqual([{ key: 'Gift', value: 'No' }]);
  click('Remove Gift');
  expect(sale.order.meta ?? []).toEqual([]);
});

it("CC3 a refused key shows the sale's refusal in the sheet", { timeout: 20_000 }, () => {
  seed({ customFields: true });
  const sheet = openDetails();
  click('Add custom field'); change('Key', '_secret'); click('Add');
  const alert = sheet.getByTestId('order-custom-fields-error');
  expect(alert.getAttribute('role')).toBe('alert');
  expect(alert.textContent).toBe(META_INVALID);
  expect(alert.textContent).toContain('does not start with "_"');
  expect(sheet.getByTestId('order-custom-field-new')).toBeTruthy();
  expect(sale.order.meta ?? []).toEqual([]);
});
