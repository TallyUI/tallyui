import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAddress } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderEditForm, type OrderEditChange, type OrderEditFormProps, type OrderEditSaveResult } from '../order/order-edit-form';

const ROWS = ['billing', 'shipping'] as const;
const COUNTRIES = [{ value: 'AU', label: 'Australia' }, { value: 'NZ', label: 'New Zealand' }];
const STATES: Record<string, { value: string; label: string }[]> = {
  AU: [{ value: 'VIC', label: 'Victoria' }, { value: 'NSW', label: 'New South Wales' }],
  NZ: [{ value: 'AUK', label: 'Auckland' }],
};
const PICKERS = { countries: COUNTRIES, statesFor: (country: string) => STATES[country] };
const BILLING: CustomerAddress = { country: 'AU', state: 'VIC', city: 'M' };
const SHIPPING: CustomerAddress = { country: 'AU', state: 'VIC', city: 'S' };

const saver = () => vi.fn<(change: OrderEditChange<CustomerAddress>) => Promise<OrderEditSaveResult<CustomerAddress>>>(async () => ({ kind: 'saved' }));
const field = (row: string, part: string) => `order-edit-form-${row}-fields-${part}`;
const saveOf = (row: string) => `order-edit-form-${row}-save`;
const byId = (testID: string) => screen.getByTestId(testID);
const press = async (testID: string) => { await act(async () => { fireEvent.click(byId(testID)); }); };
const pick = async (row: string, part: string, value: string) => { await press(field(row, part)); await press(`${field(row, part)}-${value}`); };
const disabled = (testID: string) => byId(testID).getAttribute('aria-disabled') === 'true';
/** A text input has the code as its value; a picker's trigger is no input. */
const expectInput = (row: string, part: string, value: string) => {
  expect(byId(field(row, part)).tagName, `${row} ${part}`).toBe('INPUT');
  expect((byId(field(row, part)) as HTMLInputElement).value, `${row} ${part}`).toBe(value);
};
const expectPicker = (row: string, part: string, label: string) => {
  expect(byId(field(row, part)).tagName, `${row} ${part}`).not.toBe('INPUT');
  expect(byId(field(row, part)).textContent, `${row} ${part}`).toBe(label);
};
function mount(props: Partial<OrderEditFormProps> = {}) {
  const billing = saver();
  const shipping = saver();
  render(<><OrderEditForm billingAddress={{ value: BILLING, onSave: billing }} shippingAddress={{ value: SHIPPING, onSave: shipping }} {...props} /><PortalHost /></>);
  return { billing, shipping };
}

afterEach(() => cleanup());

describe('OrderEditForm country and state pickers', { timeout: 20_000 }, () => {
  it('P1 without the props Country and State are text inputs in both rows', () => {
    mount();
    for (const row of ROWS) {
      expectInput(row, 'country', 'AU');
      expectInput(row, 'state', 'VIC');
    }
  });

  it('P2 with countries only, Country is a picker in both rows and State stays a text input', () => {
    mount({ countries: COUNTRIES });
    for (const row of ROWS) {
      expectPicker(row, 'country', 'Australia');
      expectInput(row, 'state', 'VIC');
    }
  });

  it('P3 a country pick drops the state its list lacks, and Save sends the whole address', async () => {
    const { billing, shipping } = mount(PICKERS);
    await pick('billing', 'country', 'NZ');
    await press(saveOf('billing'));
    expect(billing).toHaveBeenCalledTimes(1);
    expect(billing.mock.calls[0]?.[0]).toStrictEqual({ from: BILLING, to: { country: 'NZ', city: 'M' } });
    expect(shipping).not.toHaveBeenCalled();
  });

  it('P4 a state pick in shipping saves shipping alone', async () => {
    const { billing, shipping } = mount(PICKERS);
    for (const row of ROWS) expectPicker(row, 'state', 'Victoria');
    await pick('shipping', 'state', 'NSW');
    expect(disabled(saveOf('billing'))).toBe(true);
    await press(saveOf('shipping'));
    expect(shipping).toHaveBeenCalledTimes(1);
    expect(shipping.mock.calls[0]?.[0]).toStrictEqual({ from: SHIPPING, to: { country: 'AU', state: 'NSW', city: 'S' } });
    expect(billing).not.toHaveBeenCalled();
  });

  it('P5 a locked form opens the country picker of neither row', async () => {
    mount({ ...PICKERS, locked: 'offline' });
    for (const row of ROWS) {
      expectPicker(row, 'country', 'Australia');
      await press(field(row, 'country'));
      expect(screen.queryByTestId(field(row, 'country-search')), row).toBeNull();
      expect(screen.queryByTestId(field(row, 'country-NZ')), row).toBeNull();
    }
  });

  it('P6 a row without onSave keeps its one line of text', () => {
    mount({ ...PICKERS, billingAddress: { value: BILLING } });
    expect(byId('order-edit-form-billing-value').textContent).toBe('M, AU');
    expect(screen.queryByTestId(field('billing', 'country'))).toBeNull();
    expect(screen.queryByTestId(field('billing', 'state'))).toBeNull();
    expectPicker('shipping', 'country', 'Australia');
  });

  it('P7 picking the stored country and state again leaves nothing to save', async () => {
    mount(PICKERS);
    await pick('billing', 'country', 'NZ');
    expect(disabled(saveOf('billing'))).toBe(false);
    await pick('billing', 'country', 'AU');
    await pick('billing', 'state', 'VIC');
    expectPicker('billing', 'state', 'Victoria');
    expect(disabled(saveOf('billing'))).toBe(true);
  });
});
