import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderCustomer } from '../order/order-customer';

const customer = { id: '9', name: 'Ada Lovelace', email: 'ada@example.com', phone: '111' };
const billingAddress = {
  firstName: 'Ada', lastName: 'Byron', email: 'billing@example.com', phone: '555', address1: '12 Row', city: 'London', country: 'GB',
};
const usAddress = { firstName: 'Bob', lastName: 'Hill', address1: '12 Elm Street', city: 'Mobile', state: 'AL', postcode: '36602', country: 'US' };

describe('OrderCustomer', () => {
  it('O1 prefers the billing name, email and phone and shows the billing lines', () => {
    render(<OrderCustomer order={{ customer, billingAddress }} />);
    expect(within(screen.getByTestId('order-customer')).getByText('Customer')).toBeDefined();
    expect(screen.getByTestId('order-customer-name').textContent).toBe('Ada Byron');
    expect(screen.getByText('AB').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByTestId('order-customer-email').textContent).toBe('billing@example.com');
    expect(screen.getByTestId('order-customer-phone').textContent).toBe('555');
    expect(Array.from(screen.getByTestId('order-customer-billing').children, (line) => line.textContent))
      .toEqual(['Billing Address', 'Ada Byron', '12 Row', 'London', 'GB']);
    expect(screen.queryByTestId('order-customer-shipping')).toBeNull();
  });

  it('O2 uses the customer when there are no addresses', () => {
    render(<OrderCustomer order={{ customer }} />);
    expect(screen.getByTestId('order-customer-name').textContent).toBe('Ada Lovelace');
    expect(screen.getByText('AL')).toBeDefined();
    expect(screen.getByTestId('order-customer-email').textContent).toBe('ada@example.com');
    expect(screen.getByTestId('order-customer-phone').textContent).toBe('111');
    expect(screen.queryByTestId('order-customer-details')).toBeNull();
  });

  it('O3 uses a shipping name before the customer but omits shipping when both keys are empty', () => {
    render(<OrderCustomer order={{ customer, shippingAddress: { firstName: 'Bob', lastName: 'Hill' } }} />);
    expect(screen.getByTestId('order-customer-name').textContent).toBe('Bob Hill');
    expect(screen.getByText('BH')).toBeDefined();
    expect(screen.queryByTestId('order-customer-shipping')).toBeNull();
    expect(screen.queryByTestId('order-customer-details')).toBeNull();
  });

  it('O4 shows Guest without initials, contact lines, note or details', () => {
    render(<OrderCustomer order={{ customer: null }} />);
    expect(screen.getByTestId('order-customer-name').textContent).toBe('Guest');
    expect(screen.queryByText('G')).toBeNull();
    expect(screen.queryByTestId('order-customer-email')).toBeNull();
    expect(screen.queryByTestId('order-customer-phone')).toBeNull();
    expect(screen.queryByTestId('order-customer-note')).toBeNull();
    expect(screen.queryByTestId('order-customer-details')).toBeNull();
  });

  it('O5 shows the ID without initials', () => {
    render(<OrderCustomer order={{ customer: { id: '9' } }} />);
    expect(screen.getByTestId('order-customer-name').textContent).toBe('ID: 9');
    expect(screen.queryByText('I9')).toBeNull();
  });

  it('O6 shows the email once as the name without initials', () => {
    render(<OrderCustomer order={{ customer: { id: '9', email: 'ada@example.com' } }} />);
    expect(screen.getByTestId('order-customer-name').textContent).toBe('ada@example.com');
    expect(screen.queryByText('A')).toBeNull();
    expect(screen.queryByTestId('order-customer-email')).toBeNull();
    expect(screen.getAllByText('ada@example.com')).toHaveLength(1);
  });

  it('O7 ignores names, case and surrounding spaces when comparing addresses', () => {
    render(<OrderCustomer order={{ customer, billingAddress: { ...usAddress, address2: 'Unit A' }, shippingAddress: {
      firstName: 'Ada', lastName: 'Hill', address1: ' 12 ELM STREET ', address2: ' unit a ', city: ' mobile ',
      state: ' al ', postcode: ' 36602 ', country: ' us ',
    } }} />);
    expect(screen.getByTestId('order-customer-billing')).toBeDefined();
    expect(screen.queryByTestId('order-customer-shipping')).toBeNull();
  });

  it('O8 shows shipping when only the state differs', () => {
    render(<OrderCustomer order={{ customer, billingAddress: { ...usAddress, state: 'GA' }, shippingAddress: usAddress }} />);
    expect(Array.from(screen.getByTestId('order-customer-shipping').children, (line) => line.textContent))
      .toEqual(['Shipping Address', 'Bob Hill', '12 Elm Street', 'Mobile, AL 36602', 'US']);
  });

  it('O9 omits details when shipping has only a state', () => {
    render(<OrderCustomer order={{ customer, shippingAddress: { state: 'AL' } }} />);
    expect(screen.queryByTestId('order-customer-details')).toBeNull();
  });

  it('O10 shows billing with just a country', () => {
    render(<OrderCustomer order={{ customer, billingAddress: { country: 'US' } }} />);
    expect(within(screen.getByTestId('order-customer-billing')).getByText('US')).toBeDefined();
  });

  it('O10 shows billing contact fields at the top without an address block', () => {
    render(<OrderCustomer order={{ customer, billingAddress: { email: 'billing@example.com', phone: '555' } }} />);
    expect(screen.getByTestId('order-customer-email').textContent).toBe('billing@example.com');
    expect(screen.getByTestId('order-customer-phone').textContent).toBe('555');
    expect(screen.queryByTestId('order-customer-details')).toBeNull();
  });

  it('O11 shows a full shipping address without billing', () => {
    render(<OrderCustomer order={{ customer, shippingAddress: usAddress }} />);
    expect(within(screen.getByTestId('order-customer-shipping')).getByText('Shipping Address')).toBeDefined();
    expect(screen.queryByText('Billing Address')).toBeNull();
  });

  it('O12 uses own labels, then known types, then Other, and drops blank values', () => {
    const taxIds = [
      { type: 'eu_vat', value: 'EU1' }, { type: 'gb_vat', label: 'Trade VAT', value: 'GB2' },
      { type: 'zz_new', value: 'ZZ3' }, { type: 'constructor', value: 'X4' }, { type: 'au_abn', value: '  ' },
    ];
    render(<OrderCustomer order={{ customer: { ...customer, taxIds } }} />);
    const section = within(screen.getByTestId('order-customer-tax-ids'));
    expect(section.getByText('Tax IDs')).toBeDefined();
    const rows = section.getAllByTestId(/^order-customer-tax-id-\d+$/);
    expect(rows).toHaveLength(4);
    rows.forEach((row, index) => expect(row.dataset.testid).toBe(`order-customer-tax-id-${index}`));
    expect(rows.map((row) => Array.from(row.children, (field) => field.textContent)))
      .toEqual([['EU VAT', 'EU1'], ['Trade VAT', 'GB2'], ['Other', 'ZZ3'], ['Other', 'X4']]);
  });

  it('O13 shows tax IDs alone in details', () => {
    render(<OrderCustomer order={{ customer: { taxIds: [{ type: 'us_ein', value: '123' }] } }} />);
    const details = screen.getByTestId('order-customer-details');
    expect(details.children).toHaveLength(1);
    expect(within(details).getByTestId('order-customer-tax-ids').textContent).toBe('Tax IDsUS EIN123');
  });

  it('O14 shows the note caption and preserves line breaks', () => {
    render(<OrderCustomer order={{ customer, customerNote: 'Ring twice\nBack door' }} />);
    expect(Array.from(screen.getByTestId('order-customer-note').children, (line) => line.textContent))
      .toEqual(['Customer note', 'Ring twice\nBack door']);
  });

  it('O14 omits a whitespace-only note', () => {
    render(<OrderCustomer order={{ customer, customerNote: '   ' }} />);
    expect(screen.queryByTestId('order-customer-note')).toBeNull();
  });

  it('O15 ignores blank billing names and contact fields', () => {
    render(<OrderCustomer order={{ customer, billingAddress: { firstName: '  ', lastName: '  ', email: '  ', phone: '  ' } }} />);
    expect(screen.getByTestId('order-customer-name').textContent).toBe('Ada Lovelace');
    expect(screen.getByTestId('order-customer-email').textContent).toBe('ada@example.com');
    expect(screen.getByTestId('order-customer-phone').textContent).toBe('111');
    expect(screen.queryByTestId('order-customer-details')).toBeNull();
  });
});
